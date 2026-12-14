import { useState, type ReactNode } from "react";
import { useMediaQuery } from "@/lib/use-media-query";
import { useToastClearance } from "@/lib/toast-clearance";
import { ChevronLeft } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";

/** The Files and My Results readers share the same responsive title and actions. */
export function LibraryReaderHeader({
  backLabel,
  onClose,
  title,
  source,
  children,
}: {
  backLabel: string;
  onClose?: () => void;
  title: string;
  source: ReactNode;
  children: ReactNode;
}) {
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const compact = useMediaQuery("(max-width: 767px)");
  useToastClearance(compact ? bar : null);
  return (
    <header className="artifact-viewer-head library-reader-head">
      <div ref={setBar} className="library-reader-bar">
        {onClose && <IconButton className="library-reader-back" onClick={onClose} label={backLabel} icon={<ChevronLeft />} />}
        <div className="library-reader-actions">{children}</div>
      </div>
      <div className="artifact-viewer-title">
        <strong title={title}>{title}</strong>
        {source}
      </div>
    </header>
  );
}
