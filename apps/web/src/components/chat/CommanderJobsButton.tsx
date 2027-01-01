import { useGT } from "gt-react";
import { ListTodoIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/**
 * Shows or hides a Commander's job board tab. While hidden, a count shows the questions waiting on
 * the user, so a hidden board still says when it needs an answer.
 */
export function CommanderJobsButton({
  open,
  questionCount,
  onToggle,
}: {
  readonly open: boolean;
  readonly questionCount: number;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const showCount = !open && questionCount > 0;
  return (
    <SharedTooltipTrigger
      render={<span className="relative flex shrink-0" />}
      label={gt`Jobs`}
      side="bottom"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-pressed={open}
        aria-label={showCount ? gt`Jobs, ${{ count: questionCount }} waiting` : gt`Jobs`}
        onClick={onToggle}
      >
        <ListTodoIcon aria-hidden />
      </Button>
      {showCount ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums"
        >
          {questionCount}
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}
