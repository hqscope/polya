"use client";

import { Eraser, Grid3x3, PenLine, Trash2, Undo2, X, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import { CHAT_IMAGES_MAX } from "../../../supabase/functions/_shared/chat-images.ts";
import type { ChatPhotos } from "@/components/chat/Photos";
import { exportSize, hasDrawing, isAdded, visibleStrokes, type PaperSize, type Sketch, type Stroke } from "@/lib/sketch";

// The paper is white in both themes, so the pad shows what Polya will see.
const INK = "#191f1d";
const GRID_LINE = "#dce3e1";
const GRID_STEP = 24;
const WIDTH = { pen: 3, eraser: 26 };

function drawStroke(context: CanvasRenderingContext2D, { tool, points }: Stroke, from = 0) {
  context.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = context.fillStyle = INK;
  context.lineWidth = WIDTH[tool];
  context.lineCap = "round";
  for (let i = from; i < points.length; i++) {
    const [x, y] = points[i]!;
    context.beginPath();
    if (i === 0) {
      context.arc(x, y, WIDTH[tool] / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    // Curves through the midpoints, so a quick stroke has no corners.
    const [cx, cy] = points[i - 1]!;
    const [px, py] = points[i - 2] ?? [cx, cy];
    context.moveTo((px + cx) / 2, (py + cy) / 2);
    context.quadraticCurveTo(cx, cy, (cx + x) / 2, (cy + y) / 2);
    if (i === points.length - 1) context.lineTo(x, y);
    context.stroke();
  }
}

/** Strokes on a clear layer of their own, so the eraser never rubs out the grid. */
function drawSketch(canvas: HTMLCanvasElement, sketch: Sketch, paper: PaperSize, size: PaperSize) {
  canvas.width = Math.round(size.width);
  canvas.height = Math.round(size.height);
  const context = canvas.getContext("2d")!;
  context.scale(canvas.width / paper.width, canvas.height / paper.height);
  for (const stroke of visibleStrokes(sketch.marks)) drawStroke(context, stroke);
}

async function sketchFile(sketch: Sketch, paper: PaperSize): Promise<File> {
  const size = exportSize(paper);
  const strokes = document.createElement("canvas");
  drawSketch(strokes, sketch, paper, size);
  const page = document.createElement("canvas");
  page.width = size.width;
  page.height = size.height;
  const context = page.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size.width, size.height);
  if (sketch.grid) {
    const step = GRID_STEP * (size.width / paper.width);
    context.fillStyle = GRID_LINE;
    for (let x = step; x < size.width; x += step) context.fillRect(x, 0, 2, size.height);
    for (let y = step; y < size.height; y += step) context.fillRect(0, y, size.width, 2);
  }
  context.drawImage(strokes, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => page.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("sketch-export");
  return new File([blob], "sketch.png", { type: "image/png" });
}

/** Opens the sketch pad. What's drawn stays until it's sent. */
export function SketchButton({ photos, disabled, compact }: { photos: ChatPhotos; disabled?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const { waiting } = photos.sketch;
  return (
    <>
      <button
        type="button"
        disabled={disabled || photos.uploading}
        aria-haspopup="dialog"
        aria-label={waiting ? "Sketch, not added yet" : "Sketch"}
        title={waiting ? "Your sketch isn't in the message yet" : "Draw a graph, a mechanism or your working"}
        onClick={() => setOpen(true)}
        className={`flex h-[26px] shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[12px] font-semibold hover:border-accent hover:bg-accent-soft hover:text-accent-ink disabled:cursor-default disabled:opacity-40 ${
          waiting ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-ink2"
        }`}
      >
        <PenLine size={14} strokeWidth={1.75} aria-hidden />
        <span className={compact ? "max-sm:sr-only" : ""}>Sketch</span>
      </button>
      {open ? <SketchDialog photos={photos} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SketchDialog({ photos, onClose }: { photos: ChatPhotos; onClose: () => void }) {
  const { page: sketch, change, add, inMessage } = photos.sketch;
  const dialog = useRef<HTMLDialogElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Stroke["tool"]>("pen");
  const [room, setRoom] = useState<PaperSize | null>(null);
  const [failed, setFailed] = useState(false);
  const live = useRef<{ pointer: number; type: string; stroke: Stroke } | null>(null);
  // Once a pen has touched the page, a resting hand is not a finger drawing.
  const penOnly = useRef(false);

  const paper = sketch.paper ?? room;
  const scale = paper && room ? Math.min(room.width / paper.width, room.height / paper.height) : 1;
  const drawn = hasDrawing(sketch);
  const full = !inMessage && photos.items.length >= CHAT_IMAGES_MAX;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (width && height) setRoom({ width, height });
    });
    observer.observe(desk.current!);
    return () => observer.disconnect();
  }, []);

  function redraw() {
    if (!canvas.current || !paper) return;
    const pixels = scale * window.devicePixelRatio;
    drawSketch(canvas.current, sketch, paper, { width: paper.width * pixels, height: paper.height * pixels });
  }
  useLayoutEffect(() => {
    live.current = null;
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what changes the picture
  }, [sketch.marks, paper?.width, paper?.height, scale]);

  function pointsOf(event: PointerEvent<HTMLCanvasElement>): Stroke["points"] {
    const box = event.currentTarget.getBoundingClientRect();
    // Safari before 18.2 has no in-between points.
    const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
    return (moves.length ? moves : [event.nativeEvent])
      .map(({ clientX, clientY }) => [(clientX - box.left) / scale, (clientY - box.top) / scale]);
  }

  function start(event: PointerEvent<HTMLCanvasElement>) {
    const { pointerId, pointerType, button } = event;
    // 5 is the eraser end of a stylus.
    if (button !== 0 && button !== 5) return;
    if (pointerType === "pen") penOnly.current = true;
    else if (pointerType === "touch" && penOnly.current) return;
    if (live.current) {
      if (pointerType !== "pen" || live.current.type !== "touch") return;
      redraw();
    }
    event.currentTarget.setPointerCapture(pointerId);
    const stroke: Stroke = { tool: button === 5 ? "eraser" : tool, points: pointsOf(event).slice(-1) };
    live.current = { pointer: pointerId, type: pointerType, stroke };
    drawStroke(event.currentTarget.getContext("2d")!, stroke);
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (live.current?.pointer !== event.pointerId) return;
    const { stroke } = live.current;
    const from = stroke.points.length;
    stroke.points.push(...pointsOf(event));
    drawStroke(event.currentTarget.getContext("2d")!, stroke, from);
  }

  function finish(event: PointerEvent<HTMLCanvasElement>) {
    if (live.current?.pointer !== event.pointerId) return;
    const { stroke } = live.current;
    live.current = null;
    change({ marks: [...sketch.marks, stroke], paper });
  }

  // The device decided this touch was a palm or a system gesture.
  function cancel(event: PointerEvent<HTMLCanvasElement>) {
    if (live.current?.pointer !== event.pointerId) return;
    live.current = null;
    redraw();
  }

  const undo = () => change({ marks: sketch.marks.slice(0, -1) });

  async function addToMessage() {
    setFailed(false);
    try {
      void add(await sketchFile(sketch, paper!));
      onClose();
    } catch {
      setFailed(true);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="sketch-title"
      aria-describedby="sketch-help"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== "z" || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        undo();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden border-line bg-surface p-0 text-ink backdrop:bg-black/25 sm:m-auto sm:h-[min(680px,calc(100dvh-48px))] sm:w-[min(900px,calc(100vw-48px))] sm:rounded-2xl sm:border sm:shadow-xl"
    >
      <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[max(10px,env(safe-area-inset-bottom))]">
        <div className="flex shrink-0 items-center gap-1 px-2 py-1.5 sm:px-3">
          <h2 id="sketch-title" className="m-0 mr-auto pl-1.5 text-[15px]">Sketch</h2>
          <Tool label="Pen" Icon={PenLine} pressed={tool === "pen"} onClick={() => setTool("pen")} />
          <Tool label="Eraser" Icon={Eraser} pressed={tool === "eraser"} onClick={() => setTool("eraser")} />
          <Tool label="Undo" Icon={Undo2} disabled={sketch.marks.length === 0} onClick={undo} />
          <Tool label="Clear" Icon={Trash2} disabled={!drawn} onClick={() => change({ marks: [...sketch.marks, "clear"] })} />
          <Tool label="Grid" Icon={Grid3x3} pressed={sketch.grid} onClick={() => change({ grid: !sketch.grid })} />
          <button type="button" aria-label="Close sketch" title="Close. Your sketch stays here until you send it."
            onClick={onClose} className="ml-1 flex size-10 cursor-pointer items-center justify-center rounded-md text-ink2 hover:bg-rail">
            <X size={17} aria-hidden />
          </button>
        </div>
        <div ref={desk} className="relative mx-2 flex min-h-0 flex-1 items-center justify-center sm:mx-3">
          {paper ? (
            <div
              className="relative overflow-hidden rounded-lg bg-white ring-1 ring-line"
              style={{
                width: paper.width * scale,
                height: paper.height * scale,
                ...(sketch.grid && {
                  backgroundImage: `linear-gradient(to right, ${GRID_LINE} 1px, transparent 1px), linear-gradient(${GRID_LINE} 1px, transparent 1px)`,
                  backgroundSize: `${GRID_STEP * scale}px ${GRID_STEP * scale}px`,
                  backgroundPosition: "-1px -1px",
                }),
              }}
            >
              <canvas
                ref={canvas}
                role="img"
                aria-label={drawn ? "Your sketch" : "Blank sketch page"}
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={finish}
                onPointerCancel={cancel}
                className="block size-full cursor-crosshair touch-none select-none [-webkit-touch-callout:none]"
              />
            </div>
          ) : null}
          <p
            id="sketch-help"
            className={`pointer-events-none absolute inset-x-6 m-0 text-center text-[13px] leading-relaxed text-[#5c6562] ${drawn ? "sr-only" : ""}`}
          >
            Draw with a mouse, a finger or a pen.
            <br />
            Rather not draw? Close this to type, or add a photo.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3 px-3 pt-2.5">
          <p role="status" className="m-0 min-w-0 flex-1 text-[12.5px] text-amber">
            {failed
              ? "That sketch couldn't be added. Please try again."
              : full ? `Your message already has ${CHAT_IMAGES_MAX} photos. Remove one to add this sketch.` : null}
          </p>
          <button type="button" disabled={!drawn || full || (inMessage && isAdded(sketch))} onClick={() => void addToMessage()}
            className="button-primary shrink-0 cursor-pointer disabled:cursor-default disabled:opacity-50">
            {inMessage ? "Update in message" : "Add to message"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function Tool({ label, Icon, pressed, disabled, onClick }: {
  label: string;
  Icon: LucideIcon;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}
      className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink2 hover:bg-rail aria-pressed:bg-accent-soft aria-pressed:text-accent-ink disabled:cursor-default disabled:opacity-35">
      <Icon size={18} strokeWidth={1.75} aria-hidden />
    </button>
  );
}
