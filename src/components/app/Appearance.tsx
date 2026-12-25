"use client";

import { createContext, useContext, useId, useLayoutEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Monitor, Moon, Sun } from "lucide-react";

import { APPEARANCE_COOKIE, appearanceCookie, themeColors, type Appearance } from "@/lib/appearance";

const choices = [
  { value: "device", label: "Device", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

const AppearanceContext = createContext<{
  appearance: Appearance;
  choose: (next: Appearance) => void;
  temporary: boolean;
} | null>(null);

export function AppAppearance({ initial, children }: { initial: Appearance; children: React.ReactNode }) {
  const [appearance, setAppearance] = useState(initial);
  const [temporary, setTemporary] = useState(false);
  const pathname = usePathname();

  function choose(next: Appearance) {
    setAppearance(next);
    try {
      document.cookie = appearanceCookie(next, location.protocol === "https:");
      // Some browsers silently ignore writes in private mode.
      const name = APPEARANCE_COOKIE + "=";
      const stored = document.cookie.split(/;\s*/).find((part) => part.startsWith(name));
      setTemporary(next === "device" ? !!stored : stored !== name + next);
    } catch {
      setTemporary(true);
    }
  }

  // A prefetched page can restore the browser bar from before the switch.
  useLayoutEffect(() => {
    const scheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (scheme) scheme.content = appearance === "device" ? "light dark" : appearance;
    for (const { media, color } of themeColors(appearance)) {
      const tag = document.querySelector<HTMLMetaElement>(`meta[name="theme-color"][media="${media}"]`);
      if (tag) tag.content = color;
    }
  }, [appearance, pathname]);

  return (
    <AppearanceContext.Provider value={{ appearance, choose, temporary }}>
      <div data-polya-appearance={appearance} className="relative flex h-dvh flex-col overflow-clip bg-bg text-ink md:flex-row print:block print:h-auto print:overflow-visible">
        {children}
      </div>
    </AppearanceContext.Provider>
  );
}

export function AppearancePicker() {
  const context = useContext(AppearanceContext);
  const name = useId();
  if (!context) return null;

  return (
    <fieldset className="mt-2 min-w-0">
      <legend className="sr-only">Appearance</legend>
      <div className="grid grid-cols-3 gap-0.5 rounded-lg border border-line bg-line-soft p-0.5">
        {choices.map(({ value, label, Icon }) => (
          <label key={value} className="relative cursor-pointer">
            <input type="radio" name={name} value={value} className="peer sr-only"
              checked={context.appearance === value} onChange={() => context.choose(value)} />
            <span className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-md border border-transparent text-[11.5px] leading-none font-medium text-ink2 hover:text-ink peer-checked:border-accent peer-checked:bg-surface peer-checked:font-semibold peer-checked:text-accent-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent">
              <Icon aria-hidden size={15} /> {label}
            </span>
          </label>
        ))}
      </div>
      {context.temporary && <p role="status" className="mt-1 text-xs text-ink2">This choice lasts until you reload.</p>}
    </fieldset>
  );
}
