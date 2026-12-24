export type Appearance = "device" | "light" | "dark";

export const APPEARANCE_COOKIE = "polya.appearance";

export function appearancePreference(value: string | undefined): Appearance {
  return value === "light" || value === "dark" ? value : "device";
}

// Only an explicit override needs storage. A server-rendered preference
// avoids a flash on cold loads, including when JavaScript is slow to start.
export function appearanceCookie(appearance: Appearance, secure: boolean): string {
  const value = appearance === "device" ? "" : appearance;
  const age = value ? 365 * 24 * 60 * 60 : 0;
  return `${APPEARANCE_COOKIE}=${value}; Path=/app; Max-Age=${age}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function themeColors(appearance: Appearance) {
  return (["light", "dark"] as const).map((device) => ({
    media: `(prefers-color-scheme: ${device})`,
    color: (appearance === "device" ? device : appearance) === "dark" ? "#0f1312" : "#f7f8f8",
  }));
}
