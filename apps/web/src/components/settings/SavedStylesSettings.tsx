import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, SavedStyleSummary } from "@sparky/contracts";
import { T, useGT, useMessages } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useOptionalSettingsScope } from "./SettingsScopeContext";

/** The saved styles of the environment being set up. They belong to the machine, not a project. */
export function SavedStylesSettings() {
  const scopedEnvironmentId = useOptionalSettingsScope()?.environment?.environmentId;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId = scopedEnvironmentId ?? primaryEnvironmentId;
  return environmentId === null ? null : <SavedStylesSection environmentId={environmentId} />;
}

function SavedStylesSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.savedStyles === true,
  );
  const query = useEnvironmentQuery(
    supported ? serverEnvironment.savedStyles({ environmentId, input: {} }) : null,
    useMessages(),
  );
  const canDelete = useAtomValue(serverEnvironment.deleteSavedStyle.permissionAtom(environmentId));
  if (!supported) return null;
  const styles = query.data?.styles;

  return (
    <SettingsSection
      id="saved-styles"
      title={gt`Saved styles`}
      description={gt`Tell an agent "save this style as Clean ad" in any chat, then type @ to use it.`}
    >
      {query.error !== null ? (
        <SettingsRow title={gt`Couldn't load saved styles`} description={query.error} />
      ) : styles?.length === 0 ? (
        <SettingsRow title={gt`No saved styles yet`} />
      ) : (
        styles?.map((style) => (
          <SettingsRow
            key={style.id}
            title={style.name}
            description={style.description}
            control={
              <DeleteStyle
                environmentId={environmentId}
                style={style}
                disabled={!canDelete}
                onDeleted={query.refresh}
              />
            }
          />
        ))
      )}
    </SettingsSection>
  );
}

function DeleteStyle(props: {
  readonly environmentId: EnvironmentId;
  readonly style: SavedStyleSummary;
  readonly disabled: boolean;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const deleteStyle = useAtomCommand(serverEnvironment.deleteSavedStyle, { reportFailure: false });
  const [state, setState] = useState<"confirm" | "busy" | null>(null);
  const { name, id } = props.style;
  const remove = async () => {
    setState("busy");
    const result = await deleteStyle({ environmentId: props.environmentId, input: { id } });
    setState(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't delete ${{ style: name }}`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
      return;
    }
    props.onDeleted();
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={props.disabled}
        aria-label={gt`Delete ${{ style: name }}`}
        onClick={() => setState("confirm")}
      >
        <Trash2Icon aria-hidden />
      </Button>
      <AlertDialog
        open={state !== null}
        onOpenChange={(open) => {
          if (!open && state !== "busy") setState(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Delete ${{ style: name }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              <T>Its directions and reference pictures are removed. Sent messages keep its chip.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              disabled={state === "busy"}
              render={<Button variant="outline" disabled={state === "busy"} />}
            >
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" disabled={state === "busy"} onClick={() => void remove()}>
              {state === "busy" && <Spinner size="sm" />}
              <T>Delete</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
