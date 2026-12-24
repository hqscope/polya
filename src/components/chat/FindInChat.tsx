import { ArrowDown, ArrowUp, CornerDownLeft, Search, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { findInChat, stepMatch, type ChatMatch } from "@/lib/chat-find";
import findStyles from "./FindInChat.module.css";

type Run = { node: Node; start: number; end: number };

// Read the existing text nodes, never rewrite Markdown or KaTeX. A phrase
// may run through bold, links, or a line break. Search a formula as written
// once, instead of counting both its accessible and visual renderings.
function readMessage(message: HTMLElement) {
  const runs: Run[] = [];
  let text = "";
  function read(node: Node) {
    if (node instanceof Text) {
      runs.push({ node, start: text.length, end: text.length + node.length });
      text += node.data;
    } else if (node instanceof HTMLElement) {
      if (node.matches(".katex, button")) {
        const label = node.matches(".katex")
          ? node.querySelector("annotation")?.textContent
          : "[" + node.textContent + "]";
        if (label) {
          runs.push({ node, start: text.length, end: text.length + label.length });
          text += label;
        }
        return;
      }
      if (node.matches("p, br, li, pre, th, td, h3, h4, blockquote")) text += "\n";
      node.childNodes.forEach(read);
    }
  }
  message.querySelectorAll<HTMLElement>("[data-chat-body]").forEach(read);
  return { message, text, runs };
}

function locate(runs: Run[], match: ChatMatch) {
  const first = runs.find((run) => run.end > match.start);
  const last = runs.find((run) => run.end >= match.end);
  if (!first || !last) return null;
  const range = new Range();
  if (first.node instanceof Text) range.setStart(first.node, match.start - first.start);
  else range.setStartBefore(first.node);
  if (last.node instanceof Text) range.setEnd(last.node, match.end - last.start);
  else range.setEndAfter(last.node);
  return range;
}

function reveal(view: HTMLElement, row: ReturnType<typeof readMessage>, match: ChatMatch) {
  const range = locate(row.runs, match);
  const rect = range?.getBoundingClientRect() ?? row.message.getBoundingClientRect();
  view.scrollBy({ top: rect.top - view.getBoundingClientRect().top - Math.max(12, (view.clientHeight - rect.height) / 2) });
  // A line of code or a table can have its own horizontal scroller.
  const start = range?.startContainer;
  const column = (start instanceof HTMLElement ? start : start?.parentElement)?.closest(".overflow-x-auto");
  if (column && row.message.contains(column) && column.scrollWidth > column.clientWidth) {
    const bounds = column.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) {
      column.scrollBy({ left: rect.left - bounds.left - Math.max(8, (column.clientWidth - rect.width) / 2) });
    }
  }
  return range;
}

interface Props {
  pane: RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
  onJump: (message: number) => void;
}

const control = "flex size-9 shrink-0 items-center justify-center rounded-md text-ink2 hover:bg-rail hover:text-ink disabled:opacity-40";

export default function FindInChat({ pane, onDismiss, onJump }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const rows = useRef<ReturnType<typeof readMessage>[]>([]);
  const [matches, setMatches] = useState<ChatMatch[]>([]);
  const [position, setPosition] = useState(0);
  const [query, setQuery] = useState("");
  const current = matches[position];

  useLayoutEffect(() => {
    if (!pane.current) return;
    rows.current = Array.from(pane.current.querySelectorAll<HTMLElement>("[data-chat-message]"), readMessage);
    input.current?.focus({ preventScroll: true });
  }, [pane]);

  useLayoutEffect(() => {
    if (!current || !pane.current) return;
    const row = rows.current[current.message];
    const range = reveal(pane.current, row, current);
    row.message.setAttribute("data-find-hit", "");
    // CSS modules can scope the name inside ::highlight as well as the class.
    const key = findStyles["polya-chat-find"] ?? "polya-chat-find";
    if (range && CSS.highlights && typeof Highlight !== "undefined") {
      CSS.highlights.set(key, new Highlight(range));
    }
    return () => {
      row.message.removeAttribute("data-find-hit");
      CSS.highlights?.delete(key);
    };
  }, [current, pane]);

  function step(direction: 1 | -1) {
    setPosition((index) => stepMatch(index, matches.length, direction));
  }

  function jump() {
    if (!current || !pane.current) return;
    // The student may have scrolled away after previewing the match.
    reveal(pane.current, rows.current[current.message], current);
    onJump(current.message);
  }

  return (
    <div role="search" aria-label="Find in this conversation"
      className="shrink-0 border-b border-line bg-surface px-2 py-1.5 sm:px-7"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onDismiss();
        }
      }}>
      <div className="mx-auto flex max-w-[660px] items-center gap-0.5 sm:gap-1">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-rail px-2 focus-within:border-accent">
          <Search size={15} className="hidden shrink-0 text-ink2 sm:block" aria-hidden />
          <input ref={input} type="search" maxLength={120} value={query}
            aria-label="Find in conversation" aria-describedby="chat-find-help" placeholder="Find text"
            autoComplete="off" autoCapitalize="off" spellCheck={false}
            className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm"
            onChange={(event) => {
              setQuery(event.target.value);
              setPosition(0);
              setMatches(findInChat(rows.current.map((row) => row.text), event.target.value));
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (event.ctrlKey || event.metaKey) jump();
              else step(event.shiftKey ? -1 : 1);
            }} />
          <span id="chat-find-help" className="sr-only">Enter for next, Shift and Enter for previous. Control or Command and Enter to jump. Escape to close.</span>
          <span aria-live="polite" aria-atomic="true" className="shrink-0 text-[12px] text-ink2 tabular-nums">
            {current ? <>{position + 1} of {matches.length}<span className="sr-only"> matches</span></> : query.trim() ? "No match" : null}
          </span>
        </label>
        <button type="button" aria-label="Previous match" title="Previous match (Shift + Enter)" className={control}
          disabled={matches.length < 2} onClick={() => step(-1)}><ArrowUp size={16} aria-hidden /></button>
        <button type="button" aria-label="Next match" title="Next match (Enter)" className={control}
          disabled={matches.length < 2} onClick={() => step(1)}><ArrowDown size={16} aria-hidden /></button>
        <button type="button" aria-label="Jump to message" title="Jump to message (Ctrl or Command + Enter)" disabled={!current}
          className={control + " gap-1.5 text-[13px] font-medium text-accent-ink sm:w-auto sm:px-2"}
          onClick={jump}>
          <CornerDownLeft size={15} aria-hidden /><span className="hidden sm:inline">Jump</span>
        </button>
        <button type="button" aria-label="Close find" title="Close find (Esc)" className={control}
          onClick={onDismiss}><X size={16} aria-hidden /></button>
      </div>
    </div>
  );
}
