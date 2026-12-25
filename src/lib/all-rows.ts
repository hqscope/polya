// The most rows one request returns. The database cuts a longer list off without an error.
const PAGE = 1000;

/** Every row of a list that can be longer than one request returns. The query needs a fixed order. */
export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<{ data: T[]; error: null } | { data: null; error: { message: string } }> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) return { data: null, error };
    const next = data as T[];
    rows.push(...next);
    if (next.length < PAGE) return { data: rows, error: null };
  }
}
