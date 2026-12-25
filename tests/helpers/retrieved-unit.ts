import type { RetrievedUnit } from "../../supabase/functions/_shared/retrieval-types.ts";

export function retrievedUnit(overrides: Partial<RetrievedUnit> = {}): RetrievedUnit {
  return {
    unit_id: "u1",
    source_id: "s1",
    unit_type: "chunk",
    content_role: "material",
    ordinal: 0,
    heading_path: null,
    page_start: 3,
    page_end: 3,
    t_start_ms: null,
    t_end_ms: null,
    procedure_id: null,
    step_number: null,
    title: "Lecture 7",
    content: "Bayes rule states that",
    score: 0.9,
    ...overrides,
  };
}
