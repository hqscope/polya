import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { searchOtherCourses, searchPassages } from "@/lib/material-data";
import { isRecordId } from "../../../../../../../supabase/functions/_shared/material-focus.ts";

const QUERY_MAX = 500;

// Searches inside files here, not in the browser: a closed answer key's passage is dropped before anything is sent.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { query?: unknown; other?: unknown } | null;
  if (!isRecordId(id) || typeof body?.query !== "string" || !body.query.trim()) return answer({ error: "bad_request" }, 400);

  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage) return answer({ error: "unavailable" }, 503);
  if (!user) return answer({ error: "signed_out" }, 401);
  const search = { userId: user.id, courseId: id, query: body.query.slice(0, QUERY_MAX), signal: request.signal };
  try {
    return answer(body.other === true ? await searchOtherCourses(supabase, search) : await searchPassages(supabase, search));
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
}
