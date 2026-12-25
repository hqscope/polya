/** The browser's database client, fetched on first use so a page can show and respond before it arrives. */
export const openDatabase = async () => (await import("@/lib/supabase/browser")).createBrowserSupabaseClient();
