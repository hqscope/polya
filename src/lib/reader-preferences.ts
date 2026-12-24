export const TEXT_SIZES = [15, 18, 21] as const;
export const LINE_SPACING = [1.5, 1.75, 2] as const;
export interface ReaderPreferences {
  size: typeof TEXT_SIZES[number];
  spacing: typeof LINE_SPACING[number];
}

export const DEFAULT_READER: ReaderPreferences = { size: 15, spacing: 1.75 };
const key = "polya.reader-style.v1";

// A single device preference across courses. Accept and persist only the
// supported numeric choices, even when an older value contains other fields.
function preferences(value: unknown): ReaderPreferences {
  if (!value || typeof value !== "object") return DEFAULT_READER;
  return {
    size: TEXT_SIZES.find((n) => "size" in value && value.size === n) ?? DEFAULT_READER.size,
    spacing: LINE_SPACING.find((n) => "spacing" in value && value.spacing === n) ?? DEFAULT_READER.spacing,
  };
}

export function loadReaderPreferences(storage?: Pick<Storage, "getItem">): ReaderPreferences {
  try {
    const raw = (storage ?? window.localStorage).getItem(key);
    if (raw) return preferences(JSON.parse(raw));
  } catch { /* Private browsing or invalid data. */ }
  return DEFAULT_READER;
}

export function saveReaderPreferences(value: ReaderPreferences, storage?: Pick<Storage, "setItem">): boolean {
  try {
    (storage ?? window.localStorage).setItem(key, JSON.stringify(preferences(value)));
    return true;
  } catch {
    return false;
  }
}
