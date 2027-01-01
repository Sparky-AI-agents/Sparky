import type { Commander } from "@sparky/contracts";
import { BUILTIN_COMMANDERS, resolveCommanders } from "@sparky/shared/commanders";
import { T, useGT } from "gt-react";
import { PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { CommanderAvatar } from "../CommanderAvatar";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { CommanderEditorDialog } from "./CommanderEditorDialog";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  useScopedSettings,
  useScopedSettingsWriteAllowed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const BUILTIN_IDS: ReadonlySet<string> = new Set(
  BUILTIN_COMMANDERS.map((commander) => commander.id),
);

/**
 * Settings → Commanders. The environment's list, or the selected project's list when a project is
 * selected. Built-ins show here too; an entry with a built-in's id replaces it in that scope.
 */
export function CommandersSettingsPanel() {
  const gt = useGT();
  const { scope, target } = useSettingsScope();
  const updateSettings = useUpdateScopedSettings();
  const canWrite = useScopedSettingsWriteAllowed();
  const [editor, setEditor] = useState<{ initial: Commander | null } | null>(null);
  const jobBoardOn = useScopedSettings((settings) => settings.commanderJobBoard);

  if (target === null) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="commanders" title={gt`Commanders`}>
          {null}
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const ownList: ReadonlyArray<Commander> =
    isProjectScope && target.projectId !== null
      ? (target.settings.projectSettingsOverrides[target.projectId]?.commanders ?? [])
      : target.settings.commanders;
  const offered = resolveCommanders({ global: target.settings.commanders });
  const takenIds = new Set(offered.map((commander) => commander.id));

  const write = (next: ReadonlyArray<Commander>) => {
    void updateSettings({ commanders: [...next] });
  };
  const saveEntry = (commander: Commander) => {
    const index = ownList.findIndex((entry) => entry.id === commander.id);
    write(
      index === -1
        ? [...ownList, commander]
        : ownList.map((entry, position) => (position === index ? commander : entry)),
    );
    setEditor(null);
  };

  const sourceLabel = (commander: Commander, inOwn: boolean) => {
    const builtIn = BUILTIN_IDS.has(commander.id);
    if (inOwn && builtIn) return isProjectScope ? gt`Overridden for this project` : gt`Overridden`;
    if (inOwn) return isProjectScope ? gt`This project` : gt`Custom`;
    if (builtIn) return gt`Built-in`;
    return gt`From the environment`;
  };

  return (
    <SettingsPageContainer>
      {isProjectScope ? null : (
        <SettingsSection id="commander-job-board" title={gt`Job board`}>
          <SettingsRow
            title={gt`Job board`}
            description={
              <T>
                Show the Jobs tab, its button and its command in this environment's Commander
                threads. Open questions are kept while it is off.
              </T>
            }
            control={
              <Switch
                checked={jobBoardOn}
                onCheckedChange={(checked) =>
                  void updateSettings({ commanderJobBoard: checked })
                }
                aria-label={gt`Job board`}
              />
            }
          />
        </SettingsSection>
      )}
      <SettingsSection
        id="commanders"
        title={gt`Commanders`}
        description={
          isProjectScope
            ? gt`Who this project's threads can start as. A project entry with the same id replaces the environment's.`
            : gt`Who threads on this environment can start as. A built-in can be overridden by its id.`
        }
        headerAction={
          <Button
            size="xs"
            variant="outline"
            title={gt`A persona with its own picture, instructions and read-only setting.`}
            disabled={!canWrite}
            onClick={() => setEditor({ initial: null })}
          >
            <PlusIcon className="size-3.5" />
            <T>New Commander</T>
          </Button>
        }
      >
        <>
          {offered.map((commander) => {
            const inOwn = ownList.some((entry) => entry.id === commander.id);
            const builtIn = BUILTIN_IDS.has(commander.id);
            return (
              <div key={commander.id} className={ITEM_ROW_CLASSNAME}>
                <div className={ITEM_ROW_INNER_CLASSNAME}>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <CommanderAvatar
                      picture={commander.picture}
                      name={commander.name}
                      size={40}
                      className="size-10 rounded-lg"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span className="min-w-0 truncate text-sm font-medium text-foreground">
                          {commander.name}
                        </span>
                        {commander.readOnly ? (
                          <Badge size="sm" variant="secondary">
                            <T>Read-only</T>
                          </Badge>
                        ) : null}
                        <Badge size="sm" variant="outline">
                          {sourceLabel(commander, inOwn)}
                        </Badge>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{commander.role}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      aria-label={gt`Edit ${{ name: commander.name }}`}
                      disabled={!canWrite}
                      onClick={() => setEditor({ initial: commander })}
                    >
                      <PencilIcon className="size-3.5" />
                      <T>Edit</T>
                    </Button>
                    {inOwn ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={
                          builtIn
                            ? gt`Reset ${{ name: commander.name }} to the built-in`
                            : gt`Delete ${{ name: commander.name }}`
                        }
                        disabled={!canWrite}
                        onClick={() => write(ownList.filter((entry) => entry.id !== commander.id))}
                      >
                        {builtIn ? (
                          <RotateCcwIcon className="size-3.5" />
                        ) : (
                          <Trash2Icon className="size-3.5" />
                        )}
                        {builtIn ? <T>Reset</T> : <T>Delete</T>}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </>
      </SettingsSection>
      {editor === null ? null : (
        <CommanderEditorDialog
          key={editor.initial?.id ?? "new"}
          open
          initial={editor.initial}
          takenIds={takenIds}
          onOpenChange={(open) => {
            if (!open) setEditor(null);
          }}
          onSave={saveEntry}
        />
      )}
    </SettingsPageContainer>
  );
}
