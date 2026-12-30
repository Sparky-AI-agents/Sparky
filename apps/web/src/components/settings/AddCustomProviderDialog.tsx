import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@sparky/client-runtime/provider-instance-ids";
import { squashAtomCommandFailure } from "@sparky/client-runtime/state/runtime";
import {
  type EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceEnvironmentVariable,
} from "@sparky/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { randomUUID } from "~/lib/utils";
import { WizardFooter, WizardHeader, WizardPopup } from "../ui/wizard";
import {
  buildCustomProviderConfig,
  CUSTOM_API_KINDS,
  CUSTOM_PROVIDER_PRESETS,
  type CustomApiKind,
  type CustomModelDraft,
  cleanAddress,
  keyVariableName,
} from "./customProviderConfig";
import { ProviderEnvironmentSection } from "./ProviderInstanceCard";
import { useSecretSources } from "./SecretSourceInput";

const OPENCODE_DRIVER = ProviderDriverKind.make("opencode");

/** A model row in the form; the key keeps its field focused while the rows change around it. */
type ModelRow = CustomModelDraft & { readonly rowKey: string };

export interface AddCustomProviderDialogProps {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated?: (instanceId: ProviderInstanceId) => void;
  /** Opens the list of local harnesses, which the Add provider dialog already offers. */
  readonly onLocalHarness: () => void;
}

/** A custom endpoint: a name, an API kind, an address, its models, and the key in a secret. */
export function AddCustomProviderDialog(props: AddCustomProviderDialogProps) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useEnvironmentSettings(props.environmentId);
  const persist = usePersistEnvironmentProviderInstanceMutation(props.environmentId);
  const secretSources = useSecretSources(props.environmentId);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CustomApiKind>("openai-compatible");
  const [address, setAddress] = useState("");
  const [models, setModels] = useState<ReadonlyArray<ModelRow>>([]);
  const [needsKey, setNeedsKey] = useState(true);
  const [storedKey, setStoredKey] = useState<ProviderInstanceEnvironmentVariable | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const existingIds = new Set([
    "codex",
    "claudeAgent",
    ...Object.keys(settings.providerInstances ?? {}),
  ]);
  const instanceId = deriveAvailableInstanceId(
    (candidate) => deriveInstanceId("opencode", candidate) || "custom",
    name.trim() || "Custom",
    existingIds,
  );
  // The key's variable is named after the instance, so the name is set here, not when it was typed.
  const keyEnvironment =
    needsKey && storedKey ? [{ ...storedKey, name: keyVariableName(instanceId) }] : [];

  const applyPreset = (preset: (typeof CUSTOM_PROVIDER_PRESETS)[number]) => {
    setName(preset.name);
    setKind(preset.kind);
    setAddress(preset.address);
    setModels(preset.models.map((model) => ({ ...model, rowKey: randomUUID() })));
    setNeedsKey(preset.needsKey);
    setError(null);
  };

  const save = async () => {
    const clean = cleanAddress(address);
    if (name.trim() === "") return setError(gt`Give the provider a name.`);
    if (clean === null) return setError(gt`Enter an http or https address.`);
    if (models.length === 0 || models.some((model) => model.id.trim() === "")) {
      return setError(gt`Add at least one model id.`);
    }
    const keyEntered =
      storedKey !== undefined &&
      (typeof storedKey.value !== "string" || storedKey.value.trim() !== "");
    if (needsKey && !keyEntered) return setError(gt`Enter the API key, or turn the key off.`);
    const config = buildCustomProviderConfig({
      instanceId,
      kind,
      address: clean,
      models: models.map(({ id, images, context }) => ({
        id: id.trim(),
        images,
        ...(context === undefined ? {} : { context }),
      })),
      keyVariable: needsKey ? keyVariableName(instanceId) : null,
    });
    setError(null);
    setIsSaving(true);
    const result = await persist({
      operation: "create",
      instanceId: ProviderInstanceId.make(instanceId),
      instance: {
        driver: OPENCODE_DRIVER,
        displayName: name.trim(),
        enabled: true,
        // The config holds the address and the key's variable name, never the key itself.
        environment: [
          { name: "OPENCODE_CONFIG_CONTENT", value: config, sensitive: false },
          ...keyEnvironment,
        ],
      },
    });
    setIsSaving(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Could not add the provider.`);
      return;
    }
    toastManager.add({ type: "success", title: gt`Provider added` });
    props.onCreated?.(ProviderInstanceId.make(instanceId));
    props.onOpenChange(false);
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <WizardPopup size="wide">
        <WizardHeader
          title={gt`Add a custom provider`}
          description={
            <T>
              Any endpoint that speaks a chat API, such as a local model or a hosted service, on{" "}
              <Var>{props.environmentLabel}</Var>.
            </T>
          }
        >
          <div className="flex flex-wrap gap-2">
            {CUSTOM_PROVIDER_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                size="sm"
                variant="outline"
                onClick={() => applyPreset(preset)}
              >
                {preset.name}
              </Button>
            ))}
          </div>
        </WizardHeader>

        <div className="grid gap-3 px-6 py-4 text-sm">
          <label className="grid gap-1">
            <span className="text-muted-foreground">
              <T>Name</T>
            </span>
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className="grid gap-1">
            <span className="text-muted-foreground">
              <T>API kind</T>
            </span>
            <Select
              value={kind}
              onValueChange={(value) => value && setKind(value as CustomApiKind)}
            >
              <SelectTrigger aria-label={gt`API kind`}>
                <SelectValue>
                  {(value: CustomApiKind | null) =>
                    messages(
                      CUSTOM_API_KINDS.find((candidate) => candidate.id === value)?.label ??
                        msg(""),
                    )
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {CUSTOM_API_KINDS.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {messages(candidate.label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <label className="grid gap-1">
            <span className="text-muted-foreground">
              <T>Address</T>
            </span>
            <Input
              value={address}
              placeholder="https://"
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>

          <div className="grid gap-2">
            <span className="text-muted-foreground">
              <T>Models</T>
            </span>
            {models.map((model) => (
              <div key={model.rowKey} className="flex items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  value={model.id}
                  aria-label={gt`Model id`}
                  onChange={(event) =>
                    setModels(
                      models.map((entry) =>
                        entry.rowKey === model.rowKey
                          ? { ...entry, id: event.target.value }
                          : entry,
                      ),
                    )
                  }
                />
                <label className="flex items-center gap-1.5 whitespace-nowrap">
                  <Switch
                    checked={model.images}
                    aria-label={gt`Sees images`}
                    onCheckedChange={(checked) =>
                      setModels(
                        models.map((entry) =>
                          entry.rowKey === model.rowKey
                            ? { ...entry, images: Boolean(checked) }
                            : entry,
                        ),
                      )
                    }
                  />
                  <T>Sees images</T>
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setModels(models.filter((entry) => entry.rowKey !== model.rowKey))}
                >
                  <T>Remove</T>
                </Button>
              </div>
            ))}
            <div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setModels([...models, { id: "", images: false, rowKey: randomUUID() }])
                }
              >
                <T>Add model</T>
              </Button>
            </div>
          </div>

          <label className="flex items-center gap-2">
            <Switch
              checked={needsKey}
              onCheckedChange={(checked) => setNeedsKey(Boolean(checked))}
            />
            <T>This endpoint needs an API key</T>
          </label>
          {needsKey ? (
            <ProviderEnvironmentSection
              environment={keyEnvironment}
              onChange={(next) => setStoredKey(next[0])}
              secretSources={secretSources}
              environmentId={props.environmentId}
            />
          ) : null}
          <p className="text-xs text-muted-foreground">
            <T>
              Keys are kept in the secret store. The provider's settings hold only the key's name.
              Sparky does not send anything to the endpoint until you start a task that uses it.
            </T>
          </p>
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <WizardFooter
          leading={
            <Button variant="ghost-muted" size="sm" onClick={props.onLocalHarness}>
              <T>Use a local harness instead</T>
            </Button>
          }
        >
          <Button variant="outline" size="sm" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button size="sm" disabled={isSaving} onClick={() => void save()}>
            <T>Add provider</T>
          </Button>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
