export const READER_PAGE_SIZE = 8;

export interface Navigation {
  page: number;
  target?: string;
  focus?: boolean;
  resume?: boolean;
}

// Progress and destinations come from this exact reading or search result.
// Extraction ordinals can have gaps after a policy check or reimport.
export function readerPage<T extends { unitId: string }>(results: readonly T[], page: number, current?: string) {
  const start = page * READER_PAGE_SIZE;
  const visible = results.slice(start, start + READER_PAGE_SIZE);
  const index = start + Math.max(0, visible.findIndex((item) => item.unitId === current));

  function destination(to: number): Navigation | undefined {
    const passage = results[to];
    if (passage) return { page: Math.floor(to / READER_PAGE_SIZE), target: passage.unitId, focus: true };
  }

  return { start, visible, index, previous: destination(index - 1), next: destination(index + 1) };
}
