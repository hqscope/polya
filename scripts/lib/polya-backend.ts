// Sign-in and edge-function calls shared by the scripts that run against a
// Polya backend (default: the local stack).
const SUPABASE_URL = (process.env.POLYA_SUPABASE_URL ?? "http://127.0.0.1:54331").replace(/\/$/, "");
const ANON_KEY = process.env.POLYA_ANON_KEY ?? "";
const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;

/** Try sign-in, fall back to sign-up (local stack has confirmations disabled). */
export async function signIn(email: string, password: string): Promise<{ token: string; userId: string }> {
  for (const path of ["/auth/v1/token?grant_type=password", "/auth/v1/signup"]) {
    const resp = await fetch(`${SUPABASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: ANON_KEY },
      body: JSON.stringify({ email, password }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.access_token) {
      return { token: data.access_token as string, userId: data.user.id as string };
    }
  }
  throw new Error(`Couldn't sign in/up ${email}.`);
}

/** Call an edge function, throwing on any error status. */
export async function invoke<T>(token: string, name: string, body: Record<string, unknown>): Promise<T> {
  const resp = await fetch(`${FUNCTIONS_URL}/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      apikey: ANON_KEY,
    },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`${name} ${resp.status}: ${JSON.stringify(data)}`);
  }
  return data as T;
}
