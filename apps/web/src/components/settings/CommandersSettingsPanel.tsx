import type { Commander } from "@sparky/contracts";
import { BUILTIN_COMMANDERS, resolveCommanders } from "@sparky/shared/commanders";
import { T, useGT } from "gt-react";
import { PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { CommanderAvatar } from "../CommanderAvatar";
import { Button } from "../ui/button";
import { CommanderEditorDialog } from "./CommanderEditorDialog";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useScopedSettingsWriteAllowed, useUpdateScopedSettings } from "./useScopedSettings";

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
      <SettingsSection
        id="commanders"
        title={gt`Commanders`}
        description={
          isProjectScope
            ? gt`Who this project's threads can start as. A project entry with the same id replaces the environment's.`
            : gt`Who threads on this environment can start as. A built-in can be overridden by its id.`
        }
      >
        {offered.map((commander) => {
          const inOwn = ownList.some((entry) => entry.id === commander.id);
          const builtIn = BUILTIN_IDS.has(commander.id);
          return (
            <SettingsRow
              key={commander.id}
              title={
                <span className="inline-flex min-w-0 items-center gap-2">
                  <CommanderAvatar picture={commander.picture} name={commander.name} size={24} />
                  <span className="truncate">{commander.name}</span>
                  {commander.readOnly ? (
                    <span className="shrink-0 text-muted-foreground text-xs">
                      <T>Read-only</T>
                    </span>
                  ) : null}
                </span>
              }
              description={`${commander.role} · ${sourceLabel(commander, inOwn)}`}
              control={
                <span className="inline-flex items-center gap-1.5">
                  <Button
                    size="sm"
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
                      size="sm"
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
                </span>
              }
            />
          );
        })}
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <PlusIcon className="size-3.5 text-muted-foreground" />
              <T>New Commander</T>
            </span>
          }
          description={gt`A persona with its own picture, instructions and read-only setting.`}
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={!canWrite}
              onClick={() => setEditor({ initial: null })}
            >
              <PlusIcon className="size-3.5" />
              <T>Add</T>
            </Button>
          }
        />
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
