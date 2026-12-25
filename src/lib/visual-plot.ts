// Geometry for Polya's hand-drawn charts: tick marks, curve sampling, and the
// y range to show. Pure (no DOM, no React) so Node tests can import it.
import { evaluateExpr, parseExpr, type Expr } from "../../supabase/functions/_shared/study-expr.ts";

export interface Point {
  x: number;
  y: number;
}

/** Round, readable tick values covering [min, max]. */
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (!(max > min) || !Number.isFinite(min) || !Number.isFinite(max)) return [min];
  const rough = (max - min) / target;
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  }
  return ticks;
}

/**
 * A number for the page: no float noise, and enough digits to tell it from its
 * neighbors. `step` is the gap between ticks, when the value is one of a row.
 */
export function formatTick(value: number, step?: number): string {
  if (value === 0) return "0";
  const abs = Math.abs(value);
  // Two digits past the step's own size: steps can be 2.5 or 25.
  const digits = step
    ? Math.min(12, Math.max(4, Math.floor(Math.log10(abs)) - Math.floor(Math.log10(step)) + 2))
    : 5;
  const rounded = Number(value.toPrecision(digits));
  // With no argument, toExponential keeps only the digits the number needs.
  return abs >= 1e5 || abs < 1e-3 ? rounded.toExponential() : rounded.toString();
}

export function compileCurve(expr: string, variables: readonly string[]): Expr | null {
  const parsed = parseExpr(expr, ["x", ...variables]);
  return parsed.ok ? parsed.expr : null;
}

/** Points along a curve; gaps (NaN y) where it can't be evaluated. */
export function sampleCurve(
  expr: Expr,
  values: Readonly<Record<string, number>>,
  xMin: number,
  xMax: number,
  samples = 200,
): Point[] {
  const points: Point[] = [];
  for (let i = 0; i < samples; i++) {
    const x = xMin + ((xMax - xMin) * i) / (samples - 1);
    const result = evaluateExpr(expr, { ...values, x });
    points.push({ x, y: result.ok ? result.value : Number.NaN });
  }
  return points;
}

/**
 * The y range to draw: fixed ends where the spec gives them, otherwise the
 * sampled values with a little headroom, ignoring the extreme 2% at each end
 * so one asymptote doesn't flatten the rest of the curve.
 */
export function yRange(curves: readonly Point[][], fixedMin: number | null, fixedMax: number | null): [number, number] {
  const ys = curves.flat().map((p) => p.y).filter(Number.isFinite).sort((a, b) => a - b);
  let lo = fixedMin ?? (ys.length ? ys[Math.floor(ys.length * 0.02)] : 0);
  let hi = fixedMax ?? (ys.length ? ys[Math.min(ys.length - 1, Math.ceil(ys.length * 0.98) - 1)] : 1);
  if (!(hi > lo)) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const pad = (hi - lo) * 0.08;
  return [fixedMin ?? (lo >= 0 && lo - pad < 0 ? 0 : lo - pad), fixedMax ?? hi + pad];
}

/** SVG path data for points, broken into separate runs at gaps and off-chart jumps. */
export function pathFor(points: readonly Point[], sx: (x: number) => number, sy: (y: number) => number, yMin: number, yMax: number): string {
  const span = yMax - yMin;
  let d = "";
  let pen = false;
  for (const p of points) {
    if (!Number.isFinite(p.y) || p.y < yMin - span * 2 || p.y > yMax + span * 2) {
      pen = false;
      continue;
    }
    const y = Math.min(yMax + span, Math.max(yMin - span, p.y));
    d += `${pen ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(y).toFixed(1)}`;
    pen = true;
  }
  return d;
}
