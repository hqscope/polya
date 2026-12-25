import SourcePanel from "@/components/viewer/SourcePanel";
import SourceSheet from "@/components/viewer/SourceSheet";
import type { TutorSource } from "@/lib/sse";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "@/lib/use-media-query";

/** A cited source beside practice: a side column when wide, a sheet when narrow. */
export default function CitationViewer({ source, onClose }: { source: TutorSource | null; onClose: () => void }) {
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  if (!source) return null;
  return wide ? (
    <aside className="hidden min-h-0 w-[360px] shrink-0 flex-col border-l border-line bg-rail lg:flex">
      <SourcePanel source={source} onBack={onClose} backLabel="Close" />
    </aside>
  ) : (
    <SourceSheet source={source} onClose={onClose} />
  );
}
