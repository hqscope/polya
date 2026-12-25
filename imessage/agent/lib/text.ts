// Text helpers shared across the agent. Pure.

/** An error's message, for logs. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One line, no control characters, capped at `max` characters with an ellipsis. */
export function oneLine(value: string, max: number): string {
  const flat = value.replace(/\p{Cc}+/gu, " ").replace(/\s+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
