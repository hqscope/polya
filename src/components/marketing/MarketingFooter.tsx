import Link from "next/link";

import Logo from "@/components/Logo";
import { ownerName, SCOPE_SITE_URL } from "@/lib/seo";

const FOOTER_LINKS = [
  { href: "/try", label: "Try a problem" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/for-instructors", label: "For instructors" },
  { href: "/connect", label: "ChatGPT and Claude" },
  { href: "/about", label: "About" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
  { href: SCOPE_SITE_URL, label: "Scope" },
];

const SCOPE_PRODUCTS = [
  { href: `${SCOPE_SITE_URL}/products/extension`, label: "Scope for Canvas" },
  { href: `${SCOPE_SITE_URL}/products/lectra`, label: "Lectra Notes" },
];

export default function MarketingFooter() {
  return (
    <footer>
      <div className="mx-auto flex max-w-[1120px] flex-col gap-2.5 px-7 pt-7 pb-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Logo size={14} />
          <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2 pointer-coarse:gap-y-0">
            {FOOTER_LINKS.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className="tap inline-flex items-center text-[12.5px] text-ink3 hover:text-ink"
              >
                {label}
              </Link>
            ))}
          </div>
        </div>
        <span className="text-[12px] text-ink3">
          Course-aware AI tutoring from your Canvas courses or your own files.
        </span>
        <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2 text-[12px] text-ink3 pointer-coarse:gap-y-0">
          Also from Scope
          {SCOPE_PRODUCTS.map(({ href, label }) => (
            <Link key={href} href={href} className="tap inline-flex items-center hover:text-ink">{label}</Link>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="text-[12px] text-ink3">
            © 2026 {ownerName}. Polya is built and operated by {ownerName}{" "}
            (Scope).
          </span>
          <span className="text-[12px] text-ink3">
            Named for George Pólya, who taught the world how to solve it.
          </span>
        </div>
      </div>
    </footer>
  );
}
