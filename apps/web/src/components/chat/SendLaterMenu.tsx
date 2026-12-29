import { useGT } from "gt-react";
import { ClockIcon } from "lucide-react";
import { memo } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatShortTimestamp } from "../../timestampFormat";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { sendLaterChoices, type SendLaterChoiceId } from "./sendLater";
import { useComposerMenuState } from "./useComposerMenuState";

/** Beside Send: the same message, sent into this chat at a later time. */
export const SendLaterMenu = memo(function SendLaterMenu(props: {
  blockedReason: string | null;
  onSchedule: (runAt: Date) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const floatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.blockedReason !== null);
  const labels: Record<SendLaterChoiceId, string> = {
    fifteenMinutes: gt`In 15 minutes`,
    oneHour: gt`In 1 hour`,
    tonight: gt`Tonight`,
    tomorrowMorning: gt`Tomorrow morning`,
  };

  const pickTime = async () => {
    const choice = await requestCustomSnooze("send-later");
    if (choice) props.onSchedule(new Date(choice.snoozedUntil));
  };

  return (
    <Menu open={open} onOpenChange={setOpen}>
      {/* The span keeps the tooltip, and the reason it is off, on a disabled trigger. */}
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={props.blockedReason ?? gt`Send later`}
      >
        <MenuTrigger
          render={
            <ComposerControl
              aria-label={gt`Send later`}
              className="shrink-0"
              disabled={props.blockedReason !== null}
            />
          }
        >
          <ComposerControlIcon icon={ClockIcon} />
        </MenuTrigger>
      </SharedTooltipTrigger>
      <MenuPopup align="end" {...floatingLayerProps}>
        {sendLaterChoices(new Date()).map((choice) => (
          <MenuItem key={choice.id} onClick={() => props.onSchedule(choice.runAt)}>
            {labels[choice.id]}
            <span className="ms-auto ps-4 text-muted-foreground tabular-nums">
              {formatShortTimestamp(choice.runAt.toISOString(), timestampFormat, locale)}
            </span>
          </MenuItem>
        ))}
        <MenuItem onClick={() => void pickTime()}>{gt`Pick a time…`}</MenuItem>
      </MenuPopup>
    </Menu>
  );
});
