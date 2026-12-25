"use client";

import { ArrowRight, BookOpen, FolderOpen, MessageCircle, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from "react";

import { courseNavLabel, type CourseTab, type NavCourse } from "@/lib/app-nav";
import { courseContext, switchHref, switchResults } from "@/lib/course-switch";

const OpenSwitcher = createContext<(opener: HTMLElement) => void>(() => {});

const destinations = [
  { tab: "chat", label: "Chat", Icon: MessageCircle },
  { tab: "study", label: "Study", Icon: BookOpen },
  { tab: "materials", label: "Materials", Icon: FolderOpen },
] as const;

// A single listener and native dialog serve both launchers. Leave text editing
// shortcuts and any other open dialogs (including the mobile sheets) alone.
export function CourseSwitcher({ courses, children }: { courses: NavCourse[]; children: ReactNode }) {
  const pathname = usePathname();
  const [opened, setOpened] = useState<{ path: string; opener: HTMLElement } | null>(null);

  // Once navigation leaves the opening route, going forward or back to that
  // route must not revive the old dialog and its search.
  if (opened && opened.path !== pathname) setOpened(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey ||
        event.metaKey === event.ctrlKey || event.key.toLowerCase() !== "k") return;
      if (event.target instanceof Element && event.target.closest(
        'input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[role="combobox"]',
      )) return;
      if (document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]')) return;
      event.preventDefault();
      const focus = document.activeElement;
      setOpened({ path: pathname, opener: focus instanceof HTMLElement ? focus : document.body });
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [pathname]);

  return (
    <OpenSwitcher.Provider value={(opener) => setOpened({ path: pathname, opener })}>
      {children}
      {opened?.path === pathname && (
        <SwitchDialog courses={courses} pathname={pathname} opener={opened.opener} close={() => setOpened(null)} />
      )}
    </OpenSwitcher.Provider>
  );
}

export function CourseSwitchButton({ compact, onOpen }: { compact?: boolean; onOpen?: () => void }) {
  const open = useContext(OpenSwitcher);
  return (
    <button type="button" aria-label="Switch course" aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K"
      title="Switch course (⌘K or Ctrl+K)" data-course-switch=""
      onClick={(event) => { onOpen?.(); open(event.currentTarget); }}
      className={compact
        ? "ml-auto flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-line-soft hover:text-ink"
        : "mt-5 flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-[13px] font-medium text-ink2 shadow-card hover:border-ink3 hover:text-ink"}>
      <Search size={compact ? 18 : 15} aria-hidden />
      {!compact && <>Switch course<kbd aria-hidden className="ml-auto font-body text-[11px]">⌘ / Ctrl K</kbd></>}
    </button>
  );
}

function SwitchDialog({ courses, pathname, opener, close }: {
  courses: NavCourse[];
  pathname: string;
  opener: HTMLElement;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLAnchorElement>(null);
  const listId = useId();
  const { current, tab } = courseContext(courses, pathname);
  const [destination, setDestination] = useState<CourseTab>(tab);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const matches = switchResults(courses, query, current?.id);
  const active = Math.min(index, matches.length - 1);
  const section = destinations.findIndex(({ tab }) => tab === destination);
  const label = destinations[section].label;

  useLayoutEffect(() => {
    const element = dialog.current!;
    // A phone's software keyboard can cover part of 100dvh. Keep the results
    // scrollable above it, including when the user rotates the phone.
    const viewport = window.visualViewport;
    const fit = () => {
      if (viewport) element.style.setProperty("--switch-height", `${viewport.height * 0.82}px`);
    };
    fit();
    viewport?.addEventListener("resize", fit);
    element.showModal();
    (search.current ?? selected.current)?.focus();
    return () => {
      viewport?.removeEventListener("resize", fit);
      element.close();
      if (opener !== document.body && opener.getClientRects().length) {
        opener.focus({ preventScroll: true });
      } else {
        // The keyboard can open this from the page body, or the viewport may
        // have switched between phone and desktop while the dialog was open.
        const launchers = document.querySelectorAll<HTMLButtonElement>("[data-course-switch]");
        Array.from(launchers).find((button) => button.getClientRects().length)?.focus({ preventScroll: true });
      }
    };
  }, [opener]);

  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [active, query]);

  function changeSearch(text: string) {
    setQuery(text);
    setIndex(0);
  }

  function onKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !matches.length) return;
    if (event.key === "Enter") {
      event.preventDefault();
      selected.current?.click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
    } else if (!query && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      // Once there's text, leave horizontal arrows to the caret.
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      setDestination(destinations[(section + step + destinations.length) % destinations.length].tab);
    }
  }

  return (
    <dialog ref={dialog} aria-label="Switch course"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="mx-auto mt-[4dvh] w-[min(520px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/25 md:mt-[12dvh]">
      <div className="flex max-h-[min(var(--switch-height,82dvh),580px)] flex-col motion-safe:animate-fade-up">
        <div className="flex shrink-0 items-center gap-3 border-b border-line-soft py-2 pr-2 pl-4 focus-within:border-accent">
          <Search size={18} aria-hidden className="shrink-0 text-ink2" />
          {courses.length ? (
            <input ref={search} type="text" role="combobox" aria-label="Find a course by name or code"
              aria-autocomplete="list" aria-expanded="true" aria-controls={listId} aria-describedby={`${listId}-hint`}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
              value={query} onChange={(event) => changeSearch(event.target.value)} onKeyDown={onKey}
              placeholder="Course name or code"
              className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink2 sm:text-sm" />
          ) : <h2 className="m-0 flex-1 text-base">Switch course</h2>}
          <button type="button" aria-label="Close course switcher" onClick={close}
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-rail">
            <X size={18} aria-hidden />
          </button>
        </div>
        {courses.length === 0 ? (
          <div className="overflow-y-auto px-5 py-6 text-center text-sm text-ink2">
            <p className="mb-4">Add your first course to open its chat, study tools and materials.</p>
            <Link ref={selected} className="button-primary" href="/app/connect" prefetch={false} onNavigate={close}>Add a course</Link>
          </div>
        ) : (
          <>
            <span id={`${listId}-hint`} className="sr-only">
              Use up and down to choose a course. Before typing, use left and right to choose a section. Press Enter to open.
            </span>
            <div role="group" aria-label="Open course in" className="mx-3 my-3 flex shrink-0 gap-1 rounded-lg bg-bg p-1">
              {destinations.map(({ tab, label, Icon }) => (
                <button type="button" key={tab} aria-pressed={destination === tab}
                  onClick={() => { setDestination(tab); search.current?.focus(); }}
                  className="flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md text-[13px] font-medium text-ink2 hover:text-ink aria-pressed:bg-surface aria-pressed:text-accent-ink aria-pressed:shadow-card">
                  <Icon size={15} aria-hidden className="hidden min-[360px]:block" />
                  {label}
                </button>
              ))}
            </div>
            <div role="status" className="sr-only">
              {matches.length ? `${matches.length} ${matches.length === 1 ? "course" : "courses"}. Open in ${label}.` : "No matching courses."}
            </div>
            <div role="listbox" id={listId} aria-label="Your courses" className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">
              {matches.map((course, i) => (
                <Link key={course.id} id={`${listId}-${i}`} ref={active === i ? selected : null}
                  role="option" aria-selected={active === i} tabIndex={-1}
                  href={switchHref(course, destination)} prefetch={false} onNavigate={close}
                  title={courseNavLabel(course)}
                  className="flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 text-ink hover:bg-rail hover:text-ink aria-selected:bg-accent-soft aria-selected:text-accent-ink">
                  <span className="min-w-0 flex-1">
                    {course.code?.trim() && <span className="block truncate text-xs font-medium text-ink2">{course.code}</span>}
                    <span dir="auto" className="block truncate text-left text-sm font-semibold">{course.name}</span>
                  </span>
                  {course.id === current?.id && <span className="text-xs text-ink2">Current</span>}
                  <span className="sr-only">Open {label}</span>
                  <ArrowRight size={16} aria-hidden className={active === i ? "shrink-0" : "invisible shrink-0"} />
                </Link>
              ))}
            </div>
            {!matches.length && (
              <div className="overflow-y-auto px-4 pb-5 text-center text-sm text-ink2">
                <p>No matching courses. Try a shorter name or code.</p>
                <button type="button" className="mt-2 min-h-9 cursor-pointer font-medium text-accent-ink underline"
                  onClick={() => { changeSearch(""); search.current?.focus(); }}>Clear search</button>
              </div>
            )}
            {matches.length > 0 && (
              <div aria-hidden className="hidden shrink-0 gap-4 border-t border-line-soft bg-rail px-5 py-3 text-xs text-ink2 md:flex">
                <span>↑ ↓ Course</span>{!query && <span>← → Section</span>}
                <span>Enter to open {label}</span><span className="ml-auto">Esc to close</span>
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
