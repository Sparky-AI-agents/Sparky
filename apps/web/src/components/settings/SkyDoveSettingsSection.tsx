import { SKYDOVE_RULES_MAX, type ModelSelection } from "@sparky/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** SkyDove, in Labs → Beta. Only the desktop app on Windows can run it. */
export function SkyDoveSettingsSection() {
  return window.desktopBridge?.skyDove ? <SkyDoveSettings /> : null;
}

/** Consent first, then the model, voice, rules and extra instructions. */
function SkyDoveSettings() {
  const gt = useGT();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const agreed = settings.skyDove.accepted;

  if (!agreed) {
    return (
      <SettingsSection id="skydove" title={gt`SkyDove`}>
        <div className="space-y-3 px-4 py-4 text-sm text-muted-foreground">
          <p>
            <T>
              SkyDove sees your screen and uses your mouse and keyboard. A picture of the screen is
              sent to the model you choose for each task, so anything on screen can reach it.
            </T>
          </p>
          <p>
            <T>
              Stop it at any time with the stop button, by saying stop, or by closing the bar. It
              does nothing until you turn it on, and it asks before it sends, buys, deletes,
              installs or changes an account.
            </T>
          </p>
          <Button size="sm" onClick={() => void updateSettings({ skyDove: { accepted: true } })}>
            <T>I understand, turn SkyDove on</T>
          </Button>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection id="skydove" title={gt`SkyDove`}>
      <SkyDoveModelRow />
      <SkyDoveVoiceRow />
      <SkyDoveListenRow />
      <SkyDoveInstructionsRow />
      <SkyDoveRulesRow />
    </SettingsSection>
  );
}

function SkyDoveModelRow() {
  const gt = useGT();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const environment = environments[0];
  const providers =
    (environment && providersByEnvironment.get(environment.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const selection: ModelSelection | null =
    settings.skyDove.modelSelection ?? settings.defaultModelSelection ?? null;
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  return (
    <SettingsRow
      serverScoped
      title={gt`Model`}
      description={gt`The provider and model that run SkyDove. It needs a model that can see images. Empty follows the default model for new threads.`}
      control={
        selection ? (
          <ProviderModelPicker
            environmentId={environment?.environmentId ?? null}
            activeInstanceId={selection.instanceId}
            model={selection.model}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={modelOptions}
            onOpenProviderSetup={() => undefined}
            onInstanceModelChange={(instanceId, model) =>
              void updateSettings({ skyDove: { modelSelection: { instanceId, model } } })
            }
          />
        ) : (
          <span className="text-sm text-muted-foreground">
            <T>No model yet</T>
          </span>
        )
      }
    />
  );
}

function SkyDoveVoiceRow() {
  const gt = useGT();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  return (
    <SettingsRow
      serverScoped
      title={gt`Talk to SkyDove`}
      description={gt`Listen to your voice. It uses the dictation settings, so the speech service and what is sent to it are the same as for dictation.`}
      control={
        <Switch
          checked={settings.skyDove.voice}
          onCheckedChange={(checked) =>
            void updateSettings({ skyDove: { voice: Boolean(checked) } })
          }
          aria-label={gt`Talk to SkyDove`}
        />
      }
    />
  );
}

function SkyDoveListenRow() {
  const gt = useGT();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  return (
    <SettingsRow
      serverScoped
      title={gt`Start listening when opened`}
      description={gt`The microphone is on as soon as the bar opens. It is always shown on the bar when it is listening.`}
      control={
        <Switch
          checked={settings.skyDove.listenOnOpen}
          onCheckedChange={(checked) =>
            void updateSettings({ skyDove: { listenOnOpen: Boolean(checked) } })
          }
          aria-label={gt`Start listening when opened`}
        />
      }
    />
  );
}

function SkyDoveInstructionsRow() {
  const gt = useGT();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? settings.skyDove.instructions;
  return (
    <SettingsRow
      serverScoped
      title={gt`Extra instructions`}
      description={gt`Added to every task SkyDove runs.`}
      control={
        <Textarea
          className="min-h-20 w-72"
          value={value}
          maxLength={4000}
          aria-label={gt`Extra instructions`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft !== null && draft !== settings.skyDove.instructions) {
              void updateSettings({ skyDove: { instructions: draft.trim() } });
            }
            setDraft(null);
          }}
        />
      }
    />
  );
}

function SkyDoveRulesRow() {
  const gt = useGT();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const rules = settings.skyDove.rules;
  return (
    <SettingsRow
      serverScoped
      title={gt`Remembered rules`}
      description={gt`Rules SkyDove saved when you corrected it or said how you like things. Delete any you no longer want.`}
      control={
        rules.length === 0 ? (
          <span className="text-sm text-muted-foreground">
            <T>None yet ({SKYDOVE_RULES_MAX} at most)</T>
          </span>
        ) : (
          <ul className="w-80 space-y-1.5 text-sm">
            {rules.map((rule, index) => (
              <li key={`${index}-${rule}`} className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-words">{rule}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={gt`Delete rule`}
                  onClick={() =>
                    void updateSettings({
                      skyDove: { rules: rules.filter((_, at) => at !== index) },
                    })
                  }
                >
                  <T>Delete</T>
                </Button>
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}
