import { useGT } from "gt-react";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { cn } from "~/lib/utils";

const DOT_COUNT = 16;

export function WorkingDots({ className }: { className?: string | undefined }) {
  const gt = useGT();
  return (
    <span
      role="status"
      aria-label={gt({ context: "thread status" })`Working`}
      ref={observeVisibleAnimation}
      className={cn("working-dots", className)}
    >
      {Array.from({ length: DOT_COUNT }, (_, index) => (
        <span key={index} />
      ))}
    </span>
  );
}
