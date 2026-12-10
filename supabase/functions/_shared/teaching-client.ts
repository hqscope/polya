// One streamed conversation with the teaching model, the same way for Claude
// and Gemini. polya-tutor makes one call; polya-coach makes up to three,
// running tools between them. Each provider keeps its own transcript so a
// tool round replays the model's turn exactly as it arrived (Claude thinking
// blocks, Gemini thought signatures).
//
// Pure module: web-standard globals only (fetch is injectable for tests).
import { readSse, TurnAccumulator, type ContentBlock, type StreamUsage, type ToolUse } from "./anthropic-stream.ts";
import {
  buildGeminiRequest,
  functionResponsePart,
  GeminiTurnAccumulator,
  geminiStreamUrl,
  toGeminiContents,
  toGeminiTools,
  type GeminiContent,
  type SystemTextBlock,
  type TeachingMessage,
  type TeachingTool,
} from "./gemini-stream.ts";
import { readSsePayloads } from "./sse-read.ts";
import { providerFor, type ThinkingEffort } from "./teaching-model.ts";

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** Sonnet 5's effort when a request sends none; a Gemini call with no effort set thinks at this level. */
export const CLAUDE_DEFAULT_EFFORT: ThinkingEffort = "high";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** How to sign in to Anthropic: an API key (the edge functions), or a short-lived token (local scripts). */
export type AnthropicCredential = { apiKey: string } | { authToken: string };

export interface TeachingSetup {
  model: string;
  /** System blocks as prompts.ts builds them (Claude keeps their cache_control; Gemini drops it). */
  system: readonly (SystemTextBlock & { cache_control?: { type: "ephemeral" } })[];
  messages: readonly TeachingMessage[];
  tools?: readonly TeachingTool[];
  maxTokens: number;
  /**
   * Claude's output_config.effort and Gemini's thinkingLevel. Unset leaves the
   * Claude request without output_config (the model's default, "high" on
   * Sonnet 5), and Gemini thinks at that same level.
   */
  effort?: ThinkingEffort;
  /** Added after the tool results on the last call of a turn, which can't run tools. */
  lastCallNote?: string;
  anthropic: AnthropicCredential;
  geminiKey: string;
  fetch?: FetchLike;
}

export interface ToolResultInput {
  id: string;
  name: string;
  content: string;
  isError: boolean;
}

export type CallOutcome =
  | { ok: false; status: number; detail: string }
  | {
    ok: true;
    /** Claude's stop_reason vocabulary (Gemini's finish reasons are mapped onto it). */
    stopReason: string | null;
    /** Set when the provider declined or filtered the reply. */
    blocked: string | null;
    usage: StreamUsage;
    toolUses: ToolUse[];
    /** An error inside the stream (an `error` event, or a Gemini finish reason with nothing usable). */
    error: string | null;
    wroteText: boolean;
  };

export interface CallOptions {
  /** The last call of a turn: it carries `lastCallNote` after the latest tool results. */
  last?: boolean;
  /** Tool choice "none": the model must answer in text. */
  toolsOff?: boolean;
  signal?: AbortSignal;
}

export type StreamOut = { text?: string; toolStarted?: string };

export interface TeachingClient {
  readonly model: string;
  readonly provider: "anthropic" | "gemini";
  /** Characters in the next request's prompt (system, tools, messages), for the budget estimate. */
  requestChars(options?: CallOptions): number;
  /** Streams one call. Throws on a network error or abort; an HTTP error comes back as `ok: false`. */
  call(options: CallOptions, onOut: (out: StreamOut) => void): Promise<CallOutcome>;
  /** Appends the last call's turn and these tool results, so the next call continues the turn. */
  appendToolRound(results: readonly ToolResultInput[]): void;
}

export function createTeachingClient(setup: TeachingSetup): TeachingClient {
  return providerFor(setup.model) === "gemini" ? new GeminiClient(setup) : new AnthropicClient(setup);
}

/**
 * Whether a turn may start over on the next model in the chain: only while the
 * student has seen nothing from it, and only when this call failed (HTTP
 * error, broken stream), was declined or filtered, or produced nothing usable
 * (no text and no tool call, such as a reply that spent its whole output
 * budget thinking).
 */
export function shouldFallBack(outcome: CallOutcome | "threw", shownToStudent: boolean, hasNextModel: boolean): boolean {
  if (!hasNextModel || shownToStudent) return false;
  if (outcome === "threw" || !outcome.ok) return true;
  if (outcome.blocked) return true;
  return !outcome.wroteText && outcome.toolUses.length === 0;
}

const errorDetail = async (response: Response) => (await response.text().catch(() => "")).slice(0, 300);

class AnthropicClient implements TeachingClient {
  readonly model: string;
  readonly provider = "anthropic" as const;
  private readonly setup: TeachingSetup;
  private readonly messages: unknown[];
  private rounds = 0;
  private lastContent: ContentBlock[] = [];

  constructor(setup: TeachingSetup) {
    this.setup = setup;
    this.model = setup.model;
    this.messages = [...setup.messages];
  }

  private body(options: CallOptions): Record<string, unknown> {
    const { setup } = this;
    return {
      model: setup.model,
      max_tokens: setup.maxTokens,
      stream: true,
      ...(setup.tools ? { tools: setup.tools, tool_choice: { type: options.toolsOff ? "none" : "auto" } } : {}),
      ...(setup.effort ? { output_config: { effort: setup.effort } } : {}),
      system: setup.system,
      messages: options.last ? this.withLastCallNote() : this.messages,
    };
  }

  // The note joins the tool results that end the messages; the cached prefix is untouched.
  private withLastCallNote(): unknown[] {
    const note = this.setup.lastCallNote;
    if (!note || this.rounds === 0) return this.messages;
    const final = this.messages[this.messages.length - 1] as { role: string; content: unknown[] };
    return [...this.messages.slice(0, -1), { ...final, content: [...final.content, { type: "text", text: note }] }];
  }

  requestChars(options: CallOptions = {}): number {
    const body = this.body(options);
    return JSON.stringify({ system: body.system, tools: body.tools, messages: body.messages }).length;
  }

  async call(options: CallOptions, onOut: (out: StreamOut) => void): Promise<CallOutcome> {
    const credential = this.setup.anthropic;
    const response = await (this.setup.fetch ?? fetch)(ANTHROPIC_MESSAGES_URL, {
      method: "POST",
      signal: options.signal,
      headers: {
        ...("apiKey" in credential ? { "x-api-key": credential.apiKey } : { authorization: `Bearer ${credential.authToken}` }),
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(this.body(options)),
    });
    if (!response.ok || !response.body) return { ok: false, status: response.status, detail: await errorDetail(response) };
    const accumulator = new TurnAccumulator();
    for await (const event of readSse(response.body)) {
      const out = accumulator.onEvent(event);
      if (out.text || out.toolStarted) onOut(out);
    }
    const result = accumulator.result();
    this.lastContent = result.content;
    return {
      ok: true,
      stopReason: result.stopReason,
      blocked: result.stopReason === "refusal" ? "refusal" : null,
      usage: result.usage,
      toolUses: result.toolUses,
      error: result.error,
      wroteText: result.content.some((block) => block.type === "text" && block.text.trim().length > 0),
    };
  }

  appendToolRound(results: readonly ToolResultInput[]): void {
    this.messages.push({ role: "assistant", content: this.lastContent });
    this.messages.push({
      role: "user",
      content: results.map((result) => ({
        type: "tool_result",
        tool_use_id: result.id,
        content: result.content,
        ...(result.isError ? { is_error: true } : {}),
      })),
    });
    this.rounds++;
  }
}

class GeminiClient implements TeachingClient {
  readonly model: string;
  readonly provider = "gemini" as const;
  private readonly setup: TeachingSetup;
  private readonly contents: GeminiContent[];
  private readonly tools: ReturnType<typeof toGeminiTools> | undefined;
  private rounds = 0;
  private lastContent: GeminiContent | null = null;

  constructor(setup: TeachingSetup) {
    this.setup = setup;
    this.model = setup.model;
    this.contents = toGeminiContents(setup.messages);
    this.tools = setup.tools ? toGeminiTools(setup.tools) : undefined;
  }

  private body(options: CallOptions) {
    return buildGeminiRequest({
      system: this.setup.system,
      contents: options.last ? this.withLastCallNote() : this.contents,
      tools: this.tools,
      toolsOff: options.toolsOff,
      maxOutputTokens: this.setup.maxTokens,
      thinking: this.setup.effort ?? CLAUDE_DEFAULT_EFFORT,
    });
  }

  private withLastCallNote(): GeminiContent[] {
    const note = this.setup.lastCallNote;
    if (!note || this.rounds === 0) return this.contents;
    const final = this.contents[this.contents.length - 1];
    if (!final) return this.contents;
    return [...this.contents.slice(0, -1), { role: final.role, parts: [...final.parts, { text: note }] }];
  }

  requestChars(options: CallOptions = {}): number {
    const { systemInstruction, tools, contents } = this.body(options);
    return JSON.stringify({ systemInstruction, tools, contents }).length;
  }

  async call(options: CallOptions, onOut: (out: StreamOut) => void): Promise<CallOutcome> {
    const response = await (this.setup.fetch ?? fetch)(geminiStreamUrl(this.model), {
      method: "POST",
      signal: options.signal,
      headers: { "x-goog-api-key": this.setup.geminiKey, "content-type": "application/json" },
      body: JSON.stringify(this.body(options)),
    });
    if (!response.ok || !response.body) return { ok: false, status: response.status, detail: await errorDetail(response) };
    const accumulator = new GeminiTurnAccumulator();
    for await (const chunk of readSsePayloads(response.body)) {
      const out = accumulator.onChunk(chunk);
      if (out.text || out.toolStarted) onOut(out);
    }
    const result = accumulator.result();
    this.lastContent = result.content;
    return {
      ok: true,
      stopReason: result.stopReason,
      blocked: result.blocked,
      usage: result.usage,
      toolUses: result.toolUses,
      error: result.error,
      wroteText: result.content.parts.some((part) => "text" in part && part.text.trim().length > 0),
    };
  }

  appendToolRound(results: readonly ToolResultInput[]): void {
    if (this.lastContent) this.contents.push(this.lastContent);
    this.contents.push({
      role: "user",
      parts: results.map((result) => functionResponsePart(result, result.content, result.isError)),
    });
    this.rounds++;
    this.lastContent = null;
  }
}
