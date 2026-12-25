// Single source of truth for the public site's SEO surface: canonical origin,
// shared copy, and the list of indexable routes. Consumed by page metadata,
// robots.ts, sitemap.ts, structured-data.ts, and scripts/indexnow-ping.ts —
// keep this module free of `next` imports so plain Node (tests, scripts) can
// load it.

// Normalize a configured site origin: ensure it carries a scheme and drop any
// trailing slash. NEXT_PUBLIC_SITE_URL is often set to a bare host (e.g.
// "askpolya.com"), which `new URL()` rejects — prepend https:// so metadataBase
// and absoluteUrl() never throw at build time. Empty input → "".
export function normalizeSiteUrl(value: string | null | undefined): string {
  const trimmed = value?.trim().replace(/\/+$/, "") ?? "";
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export const siteUrl =
  normalizeSiteUrl(process.env.NEXT_PUBLIC_SITE_URL) || "https://askpolya.com";

export const siteName = "Polya";
// Polya's owner and operator. There is no incorporated entity: Noel Jubil Sason runs
// Polya as an individual, and this must match the identity verified with
// OpenAI for the ChatGPT plugin. Don't name a company here until one exists.
export const ownerName = "Noel Jubil Sason";
export const OWNER_SITE_URL = "https://noelsason.com";
export const contactEmail = "hello@askpolya.com";

// Scope's own marketing site — Polya is one of its products, not a separate
// brand, so the footer links back to it.
export const SCOPE_SITE_URL = "https://www.canvascope.org";

export const siteDescription =
  "Polya is an AI tutor that knows your courses and walks you through the work with hints, steps, and explanations that build understanding instead of handing you answers.";

export const landingTitle = "Polya: the AI tutor that knows your course";

export const landingDescription =
  "A course-aware AI tutor for your classes: hints, steps, and worked examples from your Canvas course or your own files, with citations to the course materials it uses.";

// Every indexable public route, in sitemap order. sitemap.ts and the IndexNow
// ping derive from this list — keep it equal to the routes that actually ship.
export const PUBLIC_PATHS = [
  "/",
  "/try",
  "/how-it-works",
  "/for-instructors",
  "/connect",
  "/login",
  "/about",
  "/privacy",
  "/terms",
  "/contact",
] as const;

export function absoluteUrl(path: string): string {
  return new URL(path, siteUrl).href;
}

// Spread into each page's `openGraph` — Next replaces nested metadata objects
// wholesale (no deep merge), so every page must carry the full object. That
// includes the share image, which only the landing page gets from its file.
export const defaultOpenGraph = {
  siteName,
  locale: "en_US",
  type: "website" as const,
  images: { url: "/opengraph-image", width: 1200, height: 630, alt: landingTitle },
};
