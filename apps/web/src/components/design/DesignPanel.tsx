import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import type {
  DesignPage,
  DesignSummary,
  DesignVariation,
  ScopedThreadRef,
} from "@sparky/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, LinkIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { readLocalApi } from "~/localApi";
import { useRightPanelStore } from "~/rightPanelStore";
import { designEnvironment } from "~/state/designs";
import { useQuietThreadShellSelector } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { PAGE_GAP, VARIATION_GAP } from "./connectorRoutes";
import { copyDesignLink } from "./copyDesignLink";
import { designAnnotation, frameName } from "./designAnnotation";
import { DesignCanvas } from "./DesignCanvas";
import { ConnectorHandle, DesignConnectors } from "./DesignConnectors";
import { DesignFrame } from "./DesignFrame";
import { useKept } from "./useKept";

const selectProjectId = (shell: EnvironmentThreadShell | null) => shell?.projectId ?? null;

const confirmed = async (message: string) =>
  (await readLocalApi()?.dialogs.confirm(message, { variant: "destructive" })) === true;

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

export default function DesignPanel({
  threadRef,
  designId,
}: {
  threadRef: ScopedThreadRef;
  designId: string | undefined;
}) {
  const gt = useGT();
  const environmentId = threadRef.environmentId;
  const projectId = useQuietThreadShellSelector(threadRef, selectProjectId);
  const list = useEnvironmentQuery(
    projectId === null
      ? null
      : designEnvironment.list({ environmentId, input: { projectId } }),
  );
  const designs = list.data?.designs ?? [];
  const summary = designs.find((design) => design.id === designId) ?? designs[0];

  if (summary === undefined) {
    if (list.error !== null) return <Notice>{list.error}</Notice>;
    return (
      <Notice>
        {list.data === null ? null : gt`No designs yet. Ask an agent to create one.`}
      </Notice>
    );
  }

  return (
    <OpenDesign key={summary.id} threadRef={threadRef} summary={summary} designs={designs} />
  );
}

function OpenDesign({
  threadRef,
  summary,
  designs,
}: {
  threadRef: ScopedThreadRef;
  summary: DesignSummary;
  designs: ReadonlyArray<DesignSummary>;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const designId = summary.id;
  const query = useEnvironmentQuery(
    designEnvironment.design({ environmentId, input: { designId, revision: summary.revision } }),
  );
  const design = useKept(query.data, designId);
  // Every change needs the same scope, so one answer covers them all.
  const canEdit = useAtomValue(designEnvironment.remove.permissionAtom(environmentId));
  const remove = useAtomCommand(designEnvironment.remove, { reportFailure: true });

  if (design === null) return query.error === null ? null : <Notice>{query.error}</Notice>;

  return (
    <DesignCanvas
      actions={
        <>
          <Menu>
            <MenuTrigger render={<Button variant="glass" size="xs" className="mr-auto min-w-0" />}>
              <span className="min-w-0 truncate">{summary.title}</span>
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuRadioGroup
                value={designId}
                onValueChange={(value: string) =>
                  useRightPanelStore.getState().openDesign(threadRef, value)
                }
              >
                {designs.map((entry) => (
                  <MenuRadioItem key={entry.id} value={entry.id}>
                    {entry.title}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
              {canEdit ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    onClick={async () => {
                      if (await confirmed(gt`Delete this design?`)) {
                        await remove({ environmentId, input: { designId } });
                      }
                    }}
                  >
                    {gt`Delete design`}
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
          <Button
            variant="glass"
            size="icon-xs"
            aria-label={gt`Copy link`}
            title={gt`Copy link`}
            onClick={() => void copyDesignLink(threadRef, designId)}
          >
            <LinkIcon />
          </Button>
        </>
      }
    >
      {/* Room for the names above the frames, which keep their size on screen at any zoom. */}
      <DesignConnectors environmentId={environmentId} design={design} canEdit={canEdit}>
        <div className="flex flex-col" style={{ gap: PAGE_GAP }}>
          {design.pages.length === 0 ? (
            <p className="text-sm text-muted-foreground">{gt`No pages yet.`}</p>
          ) : null}
          {design.pages.map((page) => (
            <div key={page.id} className="flex items-start" style={{ gap: VARIATION_GAP }}>
              {page.variations.map((variation) => (
                <div key={variation.id} className="group/frame relative">
                  <FrameName
                    threadRef={threadRef}
                    design={summary}
                    page={page}
                    variation={variation}
                    canEdit={canEdit}
                  />
                  <DesignFrame
                    environmentId={environmentId}
                    designId={designId}
                    variation={variation}
                    onComment={
                      canEdit
                        ? (element, comment) =>
                            useComposerDraftStore
                              .getState()
                              .addPreviewAnnotation(
                                threadRef,
                                designAnnotation({
                                  threadRef,
                                  designId,
                                  page,
                                  variation,
                                  element,
                                  comment,
                                }),
                              )
                        : undefined
                    }
                  />
                  {canEdit ? <ConnectorHandle variationId={variation.id} /> : null}
                </div>
              ))}
            </div>
          ))}
        </div>
      </DesignConnectors>
    </DesignCanvas>
  );
}

/** The one label a frame has. Clicking it offers what can be done with the variation. */
function FrameName({
  threadRef: { environmentId },
  design: { id: designId },
  page,
  variation,
  canEdit,
}: {
  threadRef: ScopedThreadRef;
  design: DesignSummary;
  page: DesignPage;
  variation: DesignVariation;
  canEdit: boolean;
}) {
  const gt = useGT();
  const duplicate = useAtomCommand(designEnvironment.duplicateVariation, { reportFailure: true });
  const remove = useAtomCommand(designEnvironment.deleteVariation, { reportFailure: true });
  const input = { designId, variationId: variation.id };
  const name = frameName(page, variation);

  return (
    <div
      className="absolute bottom-full left-0 flex origin-bottom-left pb-1 text-xs text-muted-foreground [scale:calc(1/var(--zoom))]"
      style={{ width: `calc(${variation.width}px * var(--zoom))` }}
    >
      {canEdit ? (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                className="min-w-0 cursor-pointer truncate hover:text-foreground"
              />
            }
          >
            {name}
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem onClick={() => void duplicate({ environmentId, input })}>
              {gt`Add variation`}
            </MenuItem>
            <MenuItem
              variant="destructive"
              onClick={async () => {
                if (await confirmed(gt`Delete this variation?`)) {
                  await remove({ environmentId, input });
                }
              }}
            >
              {gt`Delete variation`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <span className="min-w-0 truncate">{name}</span>
      )}
    </div>
  );
}
