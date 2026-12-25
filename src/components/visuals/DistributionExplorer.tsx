"use client";

import { useId, useMemo, useState } from "react";

import Chart, { scales } from "@/components/visuals/Chart";
import { ChipButton, Slider } from "@/components/visuals/controls";
import { MathSpan } from "@/components/MathText";
import type { VisualCallbacks } from "@/components/visuals/Visual";
import { formatTick, pathFor, yRange, type Point } from "@/lib/visual-plot";
import {
  cdf,
  density,
  FAMILY_PARAMS,
  isDiscrete,
  paramProblem,
  rangeProbability,
  support,
} from "../../../supabase/functions/_shared/distributions.ts";
import type { DistributionExplorerSpec } from "../../../supabase/functions/_shared/visuals.ts";

const FAMILY_NAMES: Record<DistributionExplorerSpec["family"], string> = {
  binomial: "Binomial",
  poisson: "Poisson",
  geometric: "Geometric",
  normal: "Normal",
  exponential: "Exponential",
  uniform: "Uniform",
};

// Keeps what's being typed: "-" and an empty box aren't numbers yet, and
// turning them into 0 would make a negative number impossible to type.
function NumberBox({ id, value, step, onChange }: {
  id: string;
  value: number;
  step: number | "any";
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <input
      id={id}
      type="number"
      value={text}
      step={step}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value !== "" && Number.isFinite(e.target.valueAsNumber)) onChange(e.target.valueAsNumber);
      }}
      onBlur={() => setText(String(value))}
      className="w-20 rounded border border-line bg-surface px-1.5 py-0.5 text-ink"
    />
  );
}

export default function DistributionExplorer({
  spec,
  callbacks,
}: {
  spec: DistributionExplorerSpec;
  callbacks: VisualCallbacks;
}) {
  const [params, setParams] = useState<Record<string, number>>(() =>
    Object.fromEntries(spec.params.map((p) => [p.name, p.value])),
  );
  const [view, setView] = useState(spec.view);
  const [range, setRange] = useState(spec.highlight);
  const fromId = useId();
  const toId = useId();
  const discrete = isDiscrete(spec.family);
  const problem = paramProblem(spec.family, params);

  const shape = useMemo(() => {
    if (problem) return null;
    const [lo, hi] = support(spec.family, params);
    const f = view === "density" ? density : cdf;
    if (discrete) {
      const ks: number[] = [];
      for (let k = Math.ceil(lo); k <= Math.floor(hi) && ks.length < 201; k++) ks.push(k);
      return { lo: lo - 0.6, hi: hi + 0.6, points: ks.map((k) => ({ x: k, y: f(spec.family, params, k) })) };
    }
    const points: Point[] = [];
    for (let i = 0; i < 240; i++) {
      const x = lo + ((hi - lo) * i) / 239;
      points.push({ x, y: f(spec.family, params, x) });
    }
    return { lo, hi, points };
  }, [problem, spec.family, params, view, discrete]);

  const interact = () => callbacks.onInteract();
  const symbol = (name: string) => FAMILY_PARAMS[spec.family].find((r) => r.name === name)?.symbol ?? name;
  const inRange = (x: number) => range !== null && x >= range.from && x <= range.to;
  const probability = range && !problem ? rangeProbability(spec.family, params, range.from, range.to) : null;
  const paramText = spec.params.map((p) => `${p.name} = ${formatTick(params[p.name] ?? p.value)}`).join(", ");

  return (
    <div className="flex flex-col gap-2.5">
      {shape ? (
        (() => {
          const [yMin, yMax] = view === "cdf" ? [0, 1.05] : yRange([shape.points], 0, null);
          const s = scales(shape.lo, shape.hi, yMin, yMax);
          const barW = Math.max(1, Math.min(28, (s.sx(1) - s.sx(0)) * 0.7));
          const label = `${FAMILY_NAMES[spec.family]} ${view === "cdf" ? "cumulative probability" : discrete ? "probabilities" : "density"} with ${paramText}.${probability !== null && range ? ` The chance of a value from ${formatTick(range.from)} to ${formatTick(range.to)} is ${probability.toFixed(4)}.` : ""}`;
          return (
            <Chart
              label={label}
              xLabel="x"
              yLabel={view === "cdf" ? "P(X ≤ x)" : discrete ? "P(X = x)" : "density"}
              xDomain={[shape.lo, shape.hi]}
              yDomain={[yMin, yMax]}
              s={s}
            >
              {discrete ? (
                shape.points.map((p) => (
                  <rect
                    key={p.x}
                    x={s.sx(p.x) - barW / 2}
                    y={s.sy(p.y)}
                    width={barW}
                    height={Math.max(0, s.y0 - s.sy(p.y))}
                    fill={inRange(p.x) ? "var(--accent)" : "var(--viz-blue)"}
                    opacity={inRange(p.x) ? 1 : 0.45}
                  />
                ))
              ) : (
                <>
                  {range && view === "density" ? (
                    <path
                      d={`${pathFor(
                        shape.points.filter((p) => inRange(p.x)),
                        s.sx,
                        s.sy,
                        yMin,
                        yMax,
                      )}L${s.sx(Math.min(range.to, shape.hi))},${s.y0}L${s.sx(Math.max(range.from, shape.lo))},${s.y0}Z`}
                      fill="var(--accent-soft)"
                      stroke="none"
                    />
                  ) : null}
                  <path
                    d={pathFor(shape.points, s.sx, s.sy, yMin, yMax)}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2.25}
                  />
                </>
              )}
            </Chart>
          );
        })()
      ) : (
        <p className="m-0 rounded-md bg-rail px-3 py-6 text-center text-[13px] text-ink2">{problem}</p>
      )}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show">
        <ChipButton pressed={view === "density"} onClick={() => { interact(); setView("density"); }}>
          {discrete ? "Probabilities" : "Density"}
        </ChipButton>
        <ChipButton pressed={view === "cdf"} onClick={() => { interact(); setView("cdf"); }}>
          Cumulative
        </ChipButton>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2.5">
        {spec.params.map((p) => (
          <Slider
            key={p.name}
            label={<MathSpan tex={symbol(p.name)} />}
            name={p.name}
            min={p.min}
            max={p.max}
            step={p.step}
            value={params[p.name] ?? p.value}
            onChange={(v) => {
              interact();
              setParams((prev) => ({ ...prev, [p.name]: v }));
            }}
          />
        ))}
      </div>
      {range ? (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink2">
          <label htmlFor={fromId}>From</label>
          <NumberBox
            id={fromId}
            value={range.from}
            step={discrete ? 1 : "any"}
            onChange={(from) => {
              interact();
              setRange({ from, to: range.to });
            }}
          />
          <label htmlFor={toId}>to</label>
          <NumberBox
            id={toId}
            value={range.to}
            step={discrete ? 1 : "any"}
            onChange={(to) => {
              interact();
              setRange({ from: range.from, to });
            }}
          />
          <output aria-live="polite" className="font-mono text-ink">
            {probability !== null ? `P = ${probability.toFixed(4)}` : ""}
          </output>
        </div>
      ) : null}
    </div>
  );
}
