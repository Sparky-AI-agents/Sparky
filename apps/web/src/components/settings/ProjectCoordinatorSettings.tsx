import {
  AuthOrchestrationOperateScope,
  PROJECT_INSTRUCTIONS_FILE,
  PROJECT_MEMORY_FILE,
  type ProjectCoordinator,
} from "@sparky/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { reportProjectFailure } from "../../hooks/useProjectGroupUpdate";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useThreadShell } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ThreadPickerButton } from "../ThreadPickerButton";
import { Button } from "../ui/button";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const DEFAULT_ROLLOVER_TOKENS = 150_000;
const STANDARD_FILES = [PROJECT_INSTRUCTIONS_FILE, PROJECT_MEMORY_FILE, "decisions.md"];

type CheckoutProps = { readonly member: SidebarProjectGroupMember; readonly disabled: boolean };

/** A coordinator and its files live on one checkout's machine, so each checkout has its own. */
export function ProjectCoordinatorSettings(props: {
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  // Older servers send no worker list and would drop these settings.
  const checkouts = props.members.filter(
    (member) => !member.isScratch && member.workers !== undefined,
  );
  if (checkouts.length === 0) return null;
  return (
    <SettingsSection
      id="project-coordinator"
      title={<T context="project coordinator">Coordinator</T>}
      description={
        <T context="project coordinator">
          One thread that runs this project's work through other threads. It and its workers share
          the instructions and memory below.
        </T>
      }
    >
      {checkouts.map((member) => (
        <CheckoutCoordinator key={member.physicalProjectKey} member={member} />
      ))}
    </SettingsSection>
  );
}

function CheckoutCoordinator({ member }: { readonly member: SidebarProjectGroupMember }) {
  const canEdit = useEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope);
  const connected = useEnvironment(member.environmentId)?.connection.phase === "connected";
  const disabled = !canEdit || !connected;
  return (
    <>
      <CoordinatorRows member={member} disabled={disabled} />
      {connected ? <MemoryEditor member={member} disabled={disabled} /> : null}
    </>
  );
}

function CoordinatorRows({ member, disabled }: CheckoutProps) {
  const { environmentId } = member;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });
  const [draft, setDraft] = useState<ProjectCoordinator | null>(null);
  const saved = member.coordinator ?? null;
  const shown = draft ?? saved;
  const threadRef = shown === null ? null : { environmentId, threadId: shown.threadId };
  const thread = useThreadShell(threadRef);

  const save = async (coordinator: ProjectCoordinator | null) => {
    const result = await updateProject({
      environmentId,
      input: { projectId: member.id, coordinator },
    });
    if (result._tag === "Failure") reportProjectFailure(gt`Could not save`, result, m);
    else setDraft(null);
  };

  return (
    <>
      <SettingsRow
        title={member.environmentLabel ?? gt`Environment`}
        description={
          shown === null ? (
            <T context="project coordinator">No coordinator</T>
          ) : (
            (thread?.title ?? shown.threadId)
          )
        }
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {threadRef !== null ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(threadRef),
                  })
                }
              >
                <T context="project coordinator">Open coordinator</T>
              </Button>
            ) : null}
            {saved !== null ? (
              <Button size="xs" variant="ghost" disabled={disabled} onClick={() => void save(null)}>
                <T context="project coordinator">Unlink</T>
              </Button>
            ) : null}
            <ThreadPickerButton
              environmentId={environmentId}
              projectId={member.id}
              label={<T context="project coordinator">Choose thread</T>}
              disabled={disabled}
              isLinked={(candidate) => candidate.id === shown?.threadId}
              onSelect={({ threadId }) =>
                setDraft({
                  rolloverTokens: DEFAULT_ROLLOVER_TOKENS,
                  rolloverOnCacheExpiry: false,
                  ...shown,
                  threadId,
                })
              }
            />
            {draft !== null ? (
              <Button size="xs" disabled={disabled} onClick={() => void save(draft)}>
                <T>Save</T>
              </Button>
            ) : null}
          </div>
        }
      />
      {shown !== null ? (
        <>
          <SettingsRow
            title={<T context="project coordinator">Start a fresh session after</T>}
            description={
              <T context="project coordinator">
                Tokens in the coordinator's session. Its next turn then starts a new session with a
                handoff. Leave empty to never do this.
              </T>
            }
            control={
              <NumberField
                value={shown.rolloverTokens}
                min={1}
                step={10_000}
                disabled={disabled}
                size="sm"
                className="w-28"
                onValueChange={(value) =>
                  setDraft({ ...shown, rolloverTokens: value === null ? null : Math.round(value) })
                }
              >
                <NumberFieldGroup>
                  <NumberFieldInput aria-label={gt`Tokens`} />
                </NumberFieldGroup>
              </NumberField>
            }
          />
          <SettingsRow
            title={
              <T context="project coordinator">
                Start a fresh session when the prompt cache expires
              </T>
            }
            control={
              <Switch
                checked={shown.rolloverOnCacheExpiry}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  setDraft({ ...shown, rolloverOnCacheExpiry: Boolean(checked) })
                }
              />
            }
          />
        </>
      ) : null}
    </>
  );
}

function MemoryEditor({ member, disabled }: CheckoutProps) {
  const { environmentId } = member;
  const gt = useGT();
  const m = useMessages();
  const [file, setFile] = useState(PROJECT_INSTRUCTIONS_FILE);
  const [draft, setDraft] = useState<{ contents: string; revision: string } | null>(null);
  const owner = { projectId: member.id };
  const query = useEnvironmentQuery(
    projectEnvironment.readMemory({ environmentId, input: { owner, file } }),
  );
  const writeMemory = useOrchestrationCommand(projectEnvironment.writeMemory, {
    reportFailure: false,
  });
  const stored = query.data;

  const save = async () => {
    if (draft === null) return;
    const result = await writeMemory({
      environmentId,
      input: { owner, file, contents: draft.contents, expectedRevision: draft.revision },
    });
    if (result._tag === "Failure") {
      reportProjectFailure(gt`Could not save file`, result, m);
      return;
    }
    // Typing goes on during a save, so only the saved text stops being a draft.
    setDraft((current) =>
      current === null || current.contents === draft.contents
        ? null
        : { ...current, revision: result.value.revision },
    );
    query.refresh();
    const { backupPath } = result.value;
    if (backupPath !== null) {
      toastManager.add({
        type: "warning",
        title: (
          <T context="project coordinator">
            <Var>{file}</Var> changed while you were editing. The other version is in{" "}
            <Var>{backupPath}</Var>.
          </T>
        ),
      });
    }
  };

  return (
    <SettingsRow
      title={<T context="project coordinator">Instructions and memory</T>}
      description={
        <Tooltip>
          <TooltipTrigger render={<code className="block max-w-full truncate font-mono" />}>
            {stored?.path}
          </TooltipTrigger>
          <TooltipPopup variant="path">{stored?.path}</TooltipPopup>
        </Tooltip>
      }
      status={query.error}
      control={
        <div className="flex items-center gap-2">
          <Select
            value={file}
            disabled={draft !== null}
            onValueChange={(next) => {
              if (next !== null) setFile(next);
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Memory`}>
              <SelectValue>{file}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {[...new Set([...STANDARD_FILES, ...(stored?.files ?? [])])].map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {draft !== null ? (
            <>
              <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
                <T>Discard</T>
              </Button>
              <Button size="xs" disabled={disabled} onClick={() => void save()}>
                <T>Save</T>
              </Button>
            </>
          ) : null}
        </div>
      }
    >
      <Textarea
        aria-label={file}
        rows={8}
        size="sm"
        disabled={disabled || stored === null}
        value={draft?.contents ?? stored?.contents ?? ""}
        onChange={(event) => {
          const contents = event.currentTarget.value;
          setDraft((current) => ({
            contents,
            revision: current?.revision ?? stored?.revision ?? "",
          }));
        }}
      />
    </SettingsRow>
  );
}
