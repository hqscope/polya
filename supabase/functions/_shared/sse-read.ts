// Server-sent events from a provider's streamed response body: one parsed
// JSON `data:` payload per event. Shared by the Anthropic and Gemini readers.
//
// Pure module: web-standard globals only (no Deno), so Node tests can import it.

/** Each event's `data:` lines joined and parsed; keepalives and malformed payloads are skipped. */
export async function* readSsePayloads(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const flush = function* (block: string): Generator<unknown> {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n")
      .trim();
    if (!data || data === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    yield parsed;
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) yield* flush(block);
  }
  buffer += decoder.decode().replace(/\r\n?/g, "\n");
  if (buffer.trim()) yield* flush(buffer);
}
