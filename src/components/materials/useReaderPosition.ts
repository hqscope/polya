import { useLayoutEffect, useRef, useState } from "react";

import type { Navigation } from "@/lib/reader-navigation";
import type { ReaderPreferences } from "@/lib/reader-preferences";

interface Props {
  navigation: Navigation;
  remember: (unit: string) => void;
  searching: boolean;
  focusMode: boolean;
  toolsOpen: boolean;
  preferences: ReaderPreferences;
}

// Track the active passage, even if earlier text is still visible at the
// end of a page. A positive fraction is progress within the article. A
// negative fraction is the space above it as a share of the viewport.
interface Anchor {
  unit: string;
  fraction: number;
}

function restore(region: HTMLElement, saved?: Anchor) {
  if (!saved) return;
  const entry = Array.from(region.querySelectorAll("article")).find((node) => node.dataset.unit === saved.unit);
  if (!entry) return;
  const bounds = entry.getBoundingClientRect();
  const height = saved.fraction < 0 ? region.clientHeight : bounds.height;
  region.scrollTop += bounds.top - region.getBoundingClientRect().top + saved.fraction * height;
}

export function useReaderPosition({ navigation, remember, searching, focusMode, toolsOpen, preferences }: Props) {
  const body = useRef<HTMLDivElement>(null);
  const top = useRef<Anchor | undefined>(undefined);
  const beforeSearch = useRef<Anchor | undefined>(undefined);
  const lastScroll = useRef(0);
  const [scrolled, setScrolled] = useState<{ navigation: Navigation; unit: string } | null>(null);
  const current = scrolled?.navigation === navigation ? scrolled.unit : navigation.target;

  // Resolve all destinations inside the freshly authorized page. Moving
  // through search matches never overwrites the place to return to.
  useLayoutEffect(() => {
    const region = body.current;
    if (!region) return;
    const articles = Array.from(region.querySelectorAll("article"));
    const entry = articles.find((node) => node.dataset.unit === navigation.target);
    if (searching && !beforeSearch.current) beforeSearch.current = top.current;
    const unit = (entry ?? articles[0])?.dataset.unit;
    top.current = unit ? { unit, fraction: 0 } : undefined;
    if (navigation.resume && beforeSearch.current?.unit === unit) top.current = beforeSearch.current;
    restore(region, top.current);
    if (!searching) beforeSearch.current = undefined;
    lastScroll.current = region.scrollTop;
    if (entry && navigation.target) {
      if (navigation.focus) entry.focus({ preventScroll: true });
      if (!searching) remember(navigation.target);
    }
  }, [navigation, remember, searching]);

  useLayoutEffect(() => {
    const region = body.current;
    if (!region) return;
    restore(region, top.current);
    lastScroll.current = region.scrollTop;
  }, [focusMode, toolsOpen, preferences]);

  function trackScroll() {
    const region = body.current;
    if (!region || region.scrollTop === lastScroll.current) return;
    lastScroll.current = region.scrollTop;
    const articles = Array.from(region.querySelectorAll("article"));
    const edge = region.getBoundingClientRect().top;
    const line = edge + region.clientHeight / 4;
    const node = region.scrollHeight - region.clientHeight - region.scrollTop < 1
      ? articles.at(-1)
      : articles.find((article) => article.getBoundingClientRect().bottom > line);
    if (!node?.dataset.unit) return;
    const unit = node.dataset.unit;
    const bounds = node.getBoundingClientRect();
    const offset = edge - bounds.top;
    top.current = { unit, fraction: offset / (offset < 0 ? region.clientHeight : bounds.height) };
    if (unit !== current) {
      setScrolled({ navigation, unit });
      if (!searching) remember(unit);
    }
  }

  return { body, current, trackScroll };
}
