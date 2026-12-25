"use client";

import { useId, type ReactNode } from "react";

import { formatTick, niceTicks } from "@/lib/visual-plot";

export const CHART_W = 520;
export const CHART_H = 280;
const M = { top: 14, right: 16, bottom: 40, left: 52 };

export interface Scales {
  sx: (x: number) => number;
  sy: (y: number) => number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

// Pixel positions are rounded to 1/100 px: the server and the browser can
// differ in the last digits of the same math (Math.exp, Math.log), which made
// a saved visual's SVG attributes fail hydration.
const px = (value: number) => Math.round(value * 100) / 100;

export function scales(xMin: number, xMax: number, yMin: number, yMax: number): Scales {
  const x0 = M.left;
  const x1 = CHART_W - M.right;
  const y0 = CHART_H - M.bottom;
  const y1 = M.top;
  return {
    sx: (x) => px(x0 + ((x - xMin) / (xMax - xMin)) * (x1 - x0)),
    sy: (y) => px(y0 - ((y - yMin) / (yMax - yMin)) * (y0 - y1)),
    x0,
    x1,
    y0,
    y1,
  };
}

interface Props {
  /** What the chart shows right now, read by screen readers. */
  label: string;
  xLabel: string;
  yLabel: string;
  xDomain: [number, number];
  yDomain: [number, number];
  s: Scales;
  children: ReactNode;
}

/** Axes, grid and tick labels around a chart's marks. */
export default function Chart({ label, xLabel, yLabel, xDomain, yDomain, s, children }: Props) {
  const xTicks = niceTicks(xDomain[0], xDomain[1], 6);
  const yTicks = niceTicks(yDomain[0], yDomain[1], 5);
  const clipId = useId();
  return (
    <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="block h-auto w-full" role="img" aria-label={label}>
      <defs>
        <clipPath id={clipId}>
          <rect x={s.x0} y={s.y1} width={s.x1 - s.x0} height={s.y0 - s.y1} />
        </clipPath>
      </defs>
      {yTicks.map((t) => (
        <g key={`y${t}`}>
          <line x1={s.x0} x2={s.x1} y1={s.sy(t)} y2={s.sy(t)} stroke="var(--line-soft)" strokeWidth={1} />
          <text x={s.x0 - 6} y={s.sy(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--ink3)">
            {formatTick(t, yTicks[1]! - yTicks[0]!)}
          </text>
        </g>
      ))}
      {xTicks.map((t) => (
        <text key={`x${t}`} x={s.sx(t)} y={s.y0 + 16} textAnchor="middle" fontSize={11} fill="var(--ink3)">
          {formatTick(t, xTicks[1]! - xTicks[0]!)}
        </text>
      ))}
      <line x1={s.x0} x2={s.x1} y1={s.y0} y2={s.y0} stroke="var(--ink3)" strokeWidth={1} />
      <line x1={s.x0} x2={s.x0} y1={s.y1} y2={s.y0} stroke="var(--ink3)" strokeWidth={1} />
      <text x={(s.x0 + s.x1) / 2} y={CHART_H - 6} textAnchor="middle" fontSize={12} fill="var(--ink2)">
        {xLabel}
      </text>
      <text
        transform={`translate(13 ${(s.y0 + s.y1) / 2}) rotate(-90)`}
        textAnchor="middle"
        fontSize={12}
        fill="var(--ink2)"
      >
        {yLabel}
      </text>
      <g clipPath={`url(#${clipId})`}>{children}</g>
    </svg>
  );
}

/** Strips $…$ math markers for SVG text, which can't hold rendered math. */
export function plainLabel(text: string): string {
  return text.replace(/\$([^$]+)\$/g, (_, tex: string) => tex.replace(/\\([a-zA-Z]+)/g, "$1").replace(/[{}]/g, ""));
}
