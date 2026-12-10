"use client";

import { useId } from "react";

import { plainLabel } from "@/components/visuals/Chart";
import type { DiagramColor, LabeledDiagramSpec } from "../../../supabase/functions/_shared/visuals.ts";

const COLORS: Record<DiagramColor, string> = {
  ink: "var(--ink)",
  muted: "var(--ink3)",
  accent: "var(--accent)",
  blue: "var(--viz-blue)",
  green: "var(--viz-green)",
  red: "var(--danger)",
  amber: "var(--amber)",
  purple: "var(--viz-purple)",
};

export default function LabeledDiagram({ spec }: { spec: LabeledDiagramSpec }) {
  const arrowId = useId();
  const parts = spec.labels.map((l) => plainLabel(l.text)).join(", ");
  return (
    <svg
      viewBox={`0 0 ${spec.width} ${spec.height}`}
      className="mx-auto block h-auto w-full"
      style={{ maxWidth: spec.width * 1.4 }}
      role="img"
      aria-label={`${spec.summary}${parts ? ` Labeled parts: ${parts}.` : ""}`}
    >
      <defs>
        <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
        </marker>
      </defs>
      {spec.shapes.map((shape, i) => {
        const color = COLORS[shape.color];
        switch (shape.type) {
          case "rect":
            return (
              <rect key={i} x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={4}
                fill={shape.fill ? color : "none"} fillOpacity={shape.fill ? 0.18 : undefined} stroke={color} strokeWidth={1.75} />
            );
          case "circle":
            return (
              <circle key={i} cx={shape.cx} cy={shape.cy} r={shape.r}
                fill={shape.fill ? color : "none"} fillOpacity={shape.fill ? 0.18 : undefined} stroke={color} strokeWidth={1.75} />
            );
          case "line":
            return (
              <line key={i} x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} stroke={color} strokeWidth={1.75}
                markerEnd={shape.arrow ? `url(#${arrowId})` : undefined} />
            );
          case "polygon":
            return (
              <polygon key={i} points={shape.points.map(([x, y]) => `${x},${y}`).join(" ")}
                fill={shape.fill ? color : "none"} fillOpacity={shape.fill ? 0.18 : undefined} stroke={color} strokeWidth={1.75} />
            );
          case "path":
            return (
              <path key={i} d={shape.d}
                fill={shape.fill ? color : "none"} fillOpacity={shape.fill ? 0.18 : undefined} stroke={color} strokeWidth={1.75} />
            );
        }
      })}
      {spec.labels.map((label, i) => (
        <text key={`l${i}`} x={label.x} y={label.y} textAnchor="middle" fontSize={12.5} fill="var(--ink)"
          paintOrder="stroke" stroke="var(--surface)" strokeWidth={3} strokeLinejoin="round">
          {plainLabel(label.text)}
        </text>
      ))}
    </svg>
  );
}
