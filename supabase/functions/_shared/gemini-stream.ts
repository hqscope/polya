// Streaming the Gemini API (`streamGenerateContent?alt=sse`) for the
// teaching model, beside anthropic-stream.ts.
//
// Requests are built from the same system blocks and messages the Claude path
// uses, so prompts stay identical across providers. A tool loop replays the
// model's turn exactly as it arrived: Gemini 4 attaches a `thoughtSignature`
// to function-call parts (and to the last part of a reply), and a replayed turn
// without them is rejected or loses its reasoning. Usage is mapped onto
// anthropic-stream's StreamUsage so the coach's totals and logs stay one shape.
//
// Pure module: web-standard globals only (no Deno), so Node tests can import it.
import type { StreamUsage, ToolUse } from "./anthropic-stream.ts";
import type { ThinkingEffort } from "./teaching-model.ts";

export const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export function geminiStreamUrl(model: string): string {
  return `${GEMINI_MODELS_URL}/${model}:streamGenerateContent?alt=sse`;
}

export type GeminiPart =
  | { text: string; thought?: boolean; thoughtSignature?: string }
  | { functionCall: { id?: string; name: string; args: Record<string, unknown> }; thoughtSignature?: string }
  | { functionResponse: { id?: string; name: string; response: Record<string, unknown> } }
  | { fileData: { mimeType: string; fileUri: string } };

export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parametersJsonSchema: unknown;
}

export interface GeminiRequest {
  systemInstruction?: { parts: { text: string }[] };
  contents: GeminiContent[];
  tools?: { functionDeclarations: GeminiFunctionDeclaration[] }[];
  toolConfig?: { functionCallingConfig: { mode: "AUTO" | "NONE" } };
  generationConfig: { maxOutputTokens: number; thinkingConfig: { thinkingLevel: ThinkingEffort } };
}

// ---------------------------------------------------------------------------
// From the Claude-shaped inputs the tutor and coach already build.
// ---------------------------------------------------------------------------

/** A system block as prompts.ts / coach-prompts.ts build it (cache_control is Claude's and is dropped). */
export interface SystemTextBlock {
  type: "text";
  text: string;
}

/** Message content the tutor and coach send before any tool round. */
export type TeachingBlock =
  | { type: "text"; text: string; cache_control?: { type: "ephemeral" } }
  | { type: "image"; source: { type: "url"; url: string } };

export interface TeachingMessage {
  role: "user" | "assistant";
  content: string | readonly TeachingBlock[];
}

/** A tool as coach-tools.ts declares it for Claude. */
export interface TeachingTool {
  name: string;
  description: string;
  input_schema: unknown;
}

/** Chat photos are uploaded as JPEGs (src/lib/photos.ts); Gemini fetches the signed link itself. */
const PHOTO_MIME = "image/jpeg";

function toParts(content: TeachingMessage["content"]): GeminiPart[] {
  if (typeof content === "string") return content ? [{ text: content }] : [];
  const parts: GeminiPart[] = [];
  for (const block of content) {
    if (block.type === "text") {
      if (block.text) parts.push({ text: block.text });
    } else {
      parts.push({ fileData: { mimeType: PHOTO_MIME, fileUri: block.source.url } });
    }
  }
  return parts;
}

/**
 * Claude-shaped messages as Gemini contents: assistant becomes "model",
 * empty messages are dropped, and back-to-back messages from the same side
 * are merged (a reply that failed to save leaves two user rows in a row).
 */
export function toGeminiContents(messages: readonly TeachingMessage[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const message of messages) {
    const parts = toParts(message.content);
    if (parts.length === 0) continue;
    const role = message.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  }
  return contents;
}

export function toGeminiTools(tools: readonly TeachingTool[]): GeminiRequest["tools"] {
  return [
    {
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parametersJsonSchema: tool.input_schema,
      })),
    },
  ];
}

export interface GeminiRequestInput {
  system: readonly SystemTextBlock[];
  contents: GeminiContent[];
  tools?: GeminiRequest["tools"];
  toolsOff?: boolean;
  maxOutputTokens: number;
  thinking: ThinkingEffort;
}

/**
 * One request body. The system instruction, tools and history come first and
 * never change within a conversation, so Gemini's implicit cache can reuse
 * the prefix (no sampling parameters: Gemini 4 rejects them).
 */
export function buildGeminiRequest(input: GeminiRequestInput): GeminiRequest {
  const request: GeminiRequest = {
    contents: input.contents,
    generationConfig: {
      maxOutputTokens: input.maxOutputTokens,
      thinkingConfig: { thinkingLevel: input.thinking },
    },
  };
  const systemParts = input.system.filter((block) => block.text).map((block) => ({ text: block.text }));
  if (systemParts.length > 0) request.systemInstruction = { parts: systemParts };
  if (input.tools) {
    request.tools = input.tools;
    request.toolConfig = { functionCallingConfig: { mode: input.toolsOff ? "NONE" : "AUTO" } };
  }
  return request;
}

/** A tool's result as the user part that answers its function call. */
export function functionResponsePart(
  call: { id: string; name: string },
  content: string,
  isError: boolean,
): GeminiPart {
  return {
    functionResponse: {
      ...(call.id ? { id: call.id } : {}),
      name: call.name,
      response: isError ? { error: content } : { content },
    },
  };
}

// ---------------------------------------------------------------------------
// Reading the stream.
// ---------------------------------------------------------------------------

/**
 * Finish reasons that mean a filter stopped the reply. RECITATION is a
 * copyright filter rather than a safety one, but to the student it looks the
 * same (a blank or cut-off answer), and course material quoted back is exactly
 * what trips it, so it is handled as a block too.
 */
export const BLOCKED_FINISH_REASONS: ReadonlySet<string> = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "IMAGE_SAFETY",
  "RECITATION",
]);

export interface GeminiTurnResult {
  /** The model's turn, exactly as it must be replayed. */
  content: GeminiContent;
  toolUses: ToolUse[];
  /** In Claude's stop_reason vocabulary: end_turn, tool_use, max_tokens, refusal; null if none arrived. */
  stopReason: string | null;
  /** Gemini's own finish reason, for logs. */
  finishReason: string | null;
  /** Set when a filter blocked the prompt or the reply: the block or finish reason. */
  blocked: string | null;
  usage: StreamUsage;
  /** An error payload inside the stream, or a finish reason that means the reply is unusable. */
  error: string | null;
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Accumulates one streamed reply. Feed every parsed SSE payload to `onChunk`;
 * it returns any visible text to forward and the name of a tool the model
 * started calling. `result()` gives the turn to replay and how it ended.
 */
export class GeminiTurnAccumulator {
  private parts: GeminiPart[] = [];
  private finishReason: string | null = null;
  private blockReason: string | null = null;
  private error: string | null = null;
  private usage: StreamUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };

  onChunk(chunk: unknown): { text?: string; toolStarted?: string } {
    if (!isRecord(chunk)) return {};
    if (isRecord(chunk.error)) {
      this.error = `${String(chunk.error.status ?? chunk.error.code ?? "error")}: ${String(chunk.error.message ?? "")}`.trim();
      return {};
    }
    if (isRecord(chunk.promptFeedback) && typeof chunk.promptFeedback.blockReason === "string") {
      this.blockReason = chunk.promptFeedback.blockReason;
    }
    if (isRecord(chunk.usageMetadata)) this.readUsage(chunk.usageMetadata);
    const candidate = Array.isArray(chunk.candidates) && isRecord(chunk.candidates[0]) ? chunk.candidates[0] : null;
    if (!candidate) return {};
    if (typeof candidate.finishReason === "string") this.finishReason = candidate.finishReason;
    const content = isRecord(candidate.content) ? candidate.content : null;
    const parts = content && Array.isArray(content.parts) ? content.parts : [];
    let text = "";
    let toolStarted: string | undefined;
    for (const part of parts) {
      if (!isRecord(part)) continue;
      const signature = typeof part.thoughtSignature === "string" ? part.thoughtSignature : undefined;
      const call = isRecord(part.functionCall) ? part.functionCall : null;
      const name = call && typeof call.name === "string" ? call.name : null;
      if (call && name) {
        this.parts.push({
          functionCall: {
            ...(typeof call.id === "string" ? { id: call.id } : {}),
            name,
            args: isRecord(call.args) ? call.args : {},
          },
          ...(signature ? { thoughtSignature: signature } : {}),
        });
        toolStarted ??= name;
      } else if (typeof part.text === "string") {
        if (part.thought === true) continue; // thought summaries are never shown or replayed
        this.appendText(part.text, signature);
        text += part.text;
      } else if (signature) {
        this.appendText("", signature);
      }
    }
    return { ...(text ? { text } : {}), ...(toolStarted ? { toolStarted } : {}) };
  }

  // Streamed text arrives a few words per chunk; consecutive pieces join into
  // one part. A signature belongs to the part it arrived on, so a piece that
  // carries one closes the current part and the next text starts a new one.
  private appendText(text: string, signature: string | undefined): void {
    const last = this.parts[this.parts.length - 1];
    if (last && "text" in last && last.thoughtSignature === undefined) {
      last.text += text;
      if (signature) last.thoughtSignature = signature;
      return;
    }
    if (!text && !signature) return;
    this.parts.push(signature ? { text, thoughtSignature: signature } : { text });
  }

  private readUsage(meta: Record<string, unknown>): void {
    const prompt = num(meta.promptTokenCount);
    const cached = num(meta.cachedContentTokenCount);
    this.usage = {
      input_tokens: Math.max(0, prompt - cached),
      output_tokens: num(meta.candidatesTokenCount) + num(meta.thoughtsTokenCount),
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: cached,
    };
  }

  result(): GeminiTurnResult {
    const toolUses: ToolUse[] = [];
    for (const part of this.parts) {
      if ("functionCall" in part) {
        toolUses.push({
          id: part.functionCall.id ?? "",
          name: part.functionCall.name,
          input: part.functionCall.args,
          raw: JSON.stringify(part.functionCall.args),
        });
      }
    }
    const blocked =
      this.blockReason ?? (this.finishReason && BLOCKED_FINISH_REASONS.has(this.finishReason) ? this.finishReason : null);
    let stopReason: string | null = null;
    let error = this.error;
    if (blocked) stopReason = "refusal";
    else if (this.finishReason === "MAX_TOKENS") stopReason = "max_tokens";
    else if (this.finishReason === "STOP") stopReason = toolUses.length > 0 ? "tool_use" : "end_turn";
    else if (this.finishReason !== null) {
      // MALFORMED_FUNCTION_CALL, UNEXPECTED_TOOL_CALL, OTHER, ...: nothing usable to run.
      error ??= `finish reason ${this.finishReason}`;
      stopReason = "end_turn";
    }
    return {
      content: { role: "model", parts: this.parts.map((part) => ({ ...part })) },
      toolUses,
      stopReason,
      finishReason: this.finishReason,
      blocked,
      usage: { ...this.usage },
      error,
    };
  }
}
