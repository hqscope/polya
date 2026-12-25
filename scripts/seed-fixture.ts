// Seeds the committed synthetic demo course into a Polya backend and runs the
// import pump to completion. Verifies the full ingest path (seed -> parse ->
// chunk -> embed -> content_units) against whichever backend the env points at.
//
// Env:
//   POLYA_SUPABASE_URL   Supabase project URL (default: local stack :54331)
//   POLYA_ANON_KEY       anon/publishable key for that project
//   POLYA_ACCESS_TOKEN   a user JWT (skip email/password sign-in if provided)
//   POLYA_TEST_EMAIL     email+password to sign in / sign up (local dev)
//   POLYA_TEST_PASSWORD
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { invoke, signIn } from "./lib/polya-backend.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureRoot = join(here, "..", "fixtures", "demo-course");

interface ManifestFile {
  title: string;
  origin: string;
  source_kind: string;
  content_role?: string;
  path: string;
  content_type: string;
  ext: string;
}
interface Manifest {
  course_name: string;
  files: ManifestFile[];
}

async function getAccessToken(): Promise<string> {
  if (process.env.POLYA_ACCESS_TOKEN) return process.env.POLYA_ACCESS_TOKEN;

  const email = process.env.POLYA_TEST_EMAIL;
  const password = process.env.POLYA_TEST_PASSWORD;
  if (!email || !password) {
    throw new Error("Provide POLYA_ACCESS_TOKEN, or POLYA_TEST_EMAIL + POLYA_TEST_PASSWORD.");
  }

  return (await signIn(email, password)).token;
}

async function main() {
  const manifest = JSON.parse(
    await readFile(join(fixtureRoot, "manifest.json"), "utf8"),
  ) as Manifest;

  const token = await getAccessToken();

  const files = await Promise.all(
    manifest.files.map(async (file) => ({
      title: file.title,
      origin: file.origin,
      source_kind: file.source_kind,
      content_role: file.content_role,
      content_type: file.content_type,
      ext: file.ext,
      content_base64: (await readFile(join(fixtureRoot, file.path))).toString("base64"),
    })),
  );

  console.log(`Seeding "${manifest.course_name}" (${files.length} files)…`);
  const seeded = await invoke<{ course_id: string; source_count: number }>(
    token,
    "polya-import",
    { action: "seed_fixture", course_name: manifest.course_name, files },
  );
  console.log(`  course_id=${seeded.course_id}, queued ${seeded.source_count} sources`);

  let done = false;
  let steps = 0;
  while (!done && steps++ < 500) {
    const result = await invoke<{
      done: boolean;
      status?: string;
      retry_after_ms?: number;
      progress: Record<string, number>;
    }>(token, "polya-import", { action: "process", course_id: seeded.course_id });
    done = result.done;
    if (result.status) {
      process.stdout.write(`  step ${steps}: ${result.status} (ready ${result.progress.ready}/${result.progress.total})\n`);
    }
    if (!done && result.retry_after_ms) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(result.retry_after_ms!, 5000)));
    }
  }
  if (!done) throw new Error(`The import didn't finish within 500 steps. COURSE_ID=${seeded.course_id}`);

  const status = await invoke<{ progress: Record<string, number>; sources: Array<Record<string, unknown>> }>(
    token,
    "polya-import",
    { action: "status", course_id: seeded.course_id },
  );
  console.log("\nFinal:", JSON.stringify(status.progress));
  for (const source of status.sources) {
    console.log(`  - ${source.title}: ${source.status} (${source.chunks_embedded} units)`);
  }
  console.log(`\nCOURSE_ID=${seeded.course_id}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
