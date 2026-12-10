"use client";

import { useMemo, useState } from "react";

import Chart, { plainLabel, scales } from "@/components/visuals/Chart";
import { ChipButton, Label, SERIES_COLORS, Slider } from "@/components/visuals/controls";
import type { VisualCallbacks } from "@/components/visuals/Visual";
import { compileCurve, formatTick, pathFor, sampleCurve, yRange } from "@/lib/visual-plot";
import type { FunctionPlotSpec } from "../../../supabase/functions/_shared/visuals.ts";

export default function FunctionPlot({ spec, callbacks }: { spec: FunctionPlotSpec; callbacks: VisualCallbacks }) {
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(spec.sliders.map((s) => [s.name, s.value])),
  );
  const names = useMemo(() => spec.sliders.map((s) => s.name), [spec.sliders]);
  const compiled = useMemo(() => spec.curves.map((c) => compileCurve(c.expr, names)), [spec.curves, names]);
  const curves = useMemo(
    () => compiled.map((expr) => (expr ? sampleCurve(expr, values, spec.x.min, spec.x.max) : [])),
    [compiled, values, spec.x.min, spec.x.max],
  );
  const [yMin, yMax] = yRange(curves, spec.y.min, spec.y.max);
  const s = scales(spec.x.min, spec.x.max, yMin, yMax);

  const set = (name: string, value: number) => {
    callbacks.onInteract();
    setValues((prev) => ({ ...prev, [name]: value }));
  };
  const applyPreset = (preset: Record<string, number>) => {
    callbacks.onInteract();
    setValues((prev) => ({ ...prev, ...preset }));
  };
  const presetActive = (preset: Record<string, number>) =>
    Object.entries(preset).every(([name, value]) => values[name] === value);

  const state = spec.sliders.map((sl) => `${plainLabel(sl.label)} ${formatTick(values[sl.name] ?? sl.value)}`).join(", ");
  const label = `${spec.summary}${state ? ` Now: ${state}.` : ""}`;

  return (
    <div className="flex flex-col gap-2.5">
      <Chart
        label={label}
        xLabel={plainLabel(spec.x.label)}
        yLabel={plainLabel(spec.y.label)}
        xDomain={[spec.x.min, spec.x.max]}
        yDomain={[yMin, yMax]}
        s={s}
      >
        {spec.marks.map((mark, i) => (
          <g key={`m${i}`}>
            <line
              x1={s.sx(mark.x)}
              x2={s.sx(mark.x)}
              y1={s.y0}
              y2={s.y1}
              stroke="var(--ink3)"
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            <text x={s.sx(mark.x) + 4} y={s.y1 + 12 + i * 14} fontSize={11} fill="var(--ink2)">
              {plainLabel(mark.label)}
            </text>
          </g>
        ))}
        {curves.map((points, i) => (
          <path
            key={`c${i}`}
            d={pathFor(points, s.sx, s.sy, yMin, yMax)}
            fill="none"
            stroke={SERIES_COLORS[i % SERIES_COLORS.length]}
            strokeWidth={2.25}
            strokeLinejoin="round"
          />
        ))}
      </Chart>
      {spec.curves.length > 1 ? (
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[12.5px] text-ink2">
          {spec.curves.map((curve, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block h-0.5 w-4 rounded"
                style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }}
              />
              <Label text={curve.label} />
            </li>
          ))}
        </ul>
      ) : null}
      {spec.sliders.length > 0 ? (
        <div className="flex flex-wrap gap-x-5 gap-y-2.5">
          {spec.sliders.map((sl) => (
            <Slider
              key={sl.name}
              label={<Label text={sl.label} />}
              name={plainLabel(sl.label)}
              min={sl.min}
              max={sl.max}
              step={sl.step}
              value={values[sl.name] ?? sl.value}
              onChange={(v) => set(sl.name, v)}
            />
          ))}
        </div>
      ) : null}
      {spec.presets.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Try a setting">
          {spec.presets.map((preset, i) => (
            <ChipButton key={i} onClick={() => applyPreset(preset.values)} pressed={presetActive(preset.values)}>
              <Label text={preset.label} />
            </ChipButton>
          ))}
        </div>
      ) : null}
    </div>
  );
}
