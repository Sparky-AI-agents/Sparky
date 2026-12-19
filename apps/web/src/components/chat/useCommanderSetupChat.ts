import type { EnvironmentId, ScopedProjectRef, ScopedThreadRef } from "@sparky/contracts";
import type { UnifiedSettings } from "@sparky/contracts/settings";
import { useState } from "react";

import { commandersForProject } from "../../commanderSettings";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { type DraftId, composerTargetKey, useComposerDraftStore } from "../../composerDraftStore";
import {
  type CommanderSetupState,
  answerCommanderSetup,
  cancelCommanderSetup,
  readyCommanderSetup,
  isCommanderSetupActive,
  startCommanderSetup,
} from "./commanderSetup.logic";

export interface CommanderSetupChat {
  /** The setup in this composer's conversation, or null when none has run here. */
  readonly setup: CommanderSetupState | null;
  /** Whether typed input belongs to the setup instead of the model. */
  readonly active: boolean;
  /** Canned start, or a restart when one is already active. */
  readonly start: () => void;
  readonly answer: (text: string) => void;
  readonly cancel: () => void;
  /** Whether the done step's "Start a thread as" button has a project to open a thread in. */
  readonly canStartThread: boolean;
  readonly startThreadAs: () => void;
}

/**
 * The /commander chat for one composer target. Local and ephemeral: it resets when the target
 * changes and is never persisted. The timeline renders its transcript and the composer feeds it.
 */
export function useCommanderSetupChat(input: {
  readonly environmentId: EnvironmentId;
  readonly draftTarget: ScopedThreadRef | DraftId;
  readonly projectRef: ScopedProjectRef | null;
  readonly settings: UnifiedSettings;
}): CommanderSetupChat {
  const { environmentId, draftTarget, projectRef, settings } = input;
  const targetKey = composerTargetKey(draftTarget);
  const [slot, setSlot] = useState<{
    readonly targetKey: string;
    readonly setup: CommanderSetupState;
  } | null>(null);
  const setup = slot?.targetKey === targetKey ? slot.setup : null;
  const updateEnvironmentSettings = useUpdateEnvironmentSettings(environmentId);
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const handleNewThread = useNewThreadHandler();

  const update = (next: CommanderSetupState) => setSlot({ targetKey, setup: next });

  const answer = (text: string) => {
    if (setup === null || !isCommanderSetupActive(setup)) return;
    const takenIds = new Set(commandersForProject(settings, null).map((entry) => entry.id));
    const result = answerCommanderSetup(setup, text, takenIds);
    update(result.state);
    if (result.created !== null) {
      void updateEnvironmentSettings({ commanders: [...settings.commanders, result.created] });
    }
  };

  const startThreadAs = () => {
    if (setup?.step !== "done") return;
    const commanderId = setup.commander.id;
    // A new-thread draft takes the Commander itself; a thread opens a new draft first, as the palette does.
    if (typeof draftTarget === "string") {
      setDraftThreadContext(draftTarget, { commanderId });
      update(readyCommanderSetup(setup));
      return;
    }
    if (projectRef === null) return;
    void handleNewThread(projectRef).then((started) => {
      if (started) setDraftThreadContext(started.draftId, { commanderId });
    });
  };

  return {
    setup,
    active: isCommanderSetupActive(setup),
    start: () => update(startCommanderSetup(setup?.transcript ?? [])),
    answer,
    cancel: () => {
      if (setup !== null) update(cancelCommanderSetup(setup));
    },
    canStartThread: typeof draftTarget === "string" || projectRef !== null,
    startThreadAs,
  };
}
