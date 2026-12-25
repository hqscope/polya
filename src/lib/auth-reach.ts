/** Supabase says "no user" both when the student is signed out and when its check never got through.
 * A dropped connection is thrown, so it isn't shown as being signed out. */
export function throwIfUnreachable(error: { name: string } | null) {
  if (error?.name === "AuthRetryableFetchError") throw error;
}
