import type { Metadata } from "next";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import MarketingHeader from "@/components/marketing/MarketingHeader";
import { defaultOpenGraph } from "@/lib/seo";
import { stripHtmlToText } from "../../../supabase/functions/_shared/canvas.ts";
import SampleChat from "./SampleChat";

const title = "Try a problem";
const description =
  "Try Polya on one biology problem. Ask for the answer, get a hint instead, and open the exact line of the lecture behind it. No sign-in needed.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/try" },
  openGraph: { ...defaultOpenGraph, url: "/try", title, description },
};

export default async function TryPage() {
  const lecture = await readFile(join(process.cwd(), "fixtures/demo-course/pages/lecture-15-hardy-weinberg.html"), "utf8");
  return (
    <div data-polya-appearance="device" className="flex h-dvh min-h-[480px] flex-col bg-bg text-ink">
      <MarketingHeader wide />
      <SampleChat lecture={stripHtmlToText(lecture)} />
    </div>
  );
}
