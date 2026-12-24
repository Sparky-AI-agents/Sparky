import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderCapabilities,
} from "@sparky/contracts";
import { commanderNotesContext } from "@sparky/shared/commanders";

import type { ProviderAdapterTurnInput } from "./ProviderAdapter.ts";
import { buildCommanderInstructions } from "./runtimeInstructions.ts";

export type AppContext = NonNullable<ProviderAdapterTurnInput["appContext"]>;
export type AppContextEntry = AppContext[number];

type CommanderThread = Pick<OrchestrationV2AppThread, "commander" | "commanderNotes">;

/** A Commander works only through Sparky's tools, so a provider that cannot call them cannot run one. */
export const canRunCommander = (
  capabilities: Pick<OrchestrationV2ProviderCapabilities, "tools">,
): boolean => capabilities.tools.supportsMcpTools;

/** What a Commander thread is told with every turn and every message sent during one. */
export function commanderTurnContext(thread: CommanderThread): AppContext {
  const { commander } = thread;
  if (commander === undefined) return [];
  const notes = commanderNotesContext(thread.commanderNotes ?? []);
  return [
    ...(notes === undefined ? [] : [{ key: "sparky_commander_notes", text: notes }]),
    {
      key: "sparky_commander_reminder",
      text: [
        `You are still working as ${commander.name.replaceAll(/\s+/g, " ").trim()}. Your Commander instructions apply to this turn.`,
        ...(commander.readOnly ? ["This thread is read-only."] : []),
      ].join(" "),
      everyTurn: true,
    },
  ];
}

/** Entries an app wrote are marked external, so the model reads them as quoted input. */
export function formatAppContextEntry(entry: AppContextEntry): string {
  if (entry.everyTurn || entry.project === "instructions") {
    return `<${entry.key}>${entry.text}</${entry.key}>`;
  }
  const updatedAt = entry.updatedAt === undefined ? "" : ` updated_at="${entry.updatedAt}"`;
  return `<external_${entry.key}${updatedAt}>${entry.text}</external_${entry.key}>`;
}

/**
 * The context block for adapters that keep no record of what the conversation was told. Sending all
 * of it each time needs no compaction signal. Only Commander threads get app and Commander entries.
 */
export function commanderPromptContext(
  thread: CommanderThread,
  appContext: AppContext | undefined,
): string | undefined {
  const entries = (appContext ?? []).filter(
    (entry) => thread.commander !== undefined || entry.project !== undefined,
  );
  return entries.length === 0 ? undefined : entries.map(formatAppContextEntry).join("\n");
}

/** Goes last, so a prompt still opens with the user's words. */
export function withCommanderPromptContext(
  prompt: string,
  thread: CommanderThread,
  appContext: AppContext | undefined,
): string {
  const context = commanderPromptContext(thread, appContext);
  if (context === undefined) return prompt;
  return prompt.length === 0 ? context : `${prompt}\n\n${context}`;
}

/** For providers whose instructions ride on the prompt: a compaction drops them with the history. */
export function commanderCompactionContext(thread: CommanderThread): AppContext {
  return thread.commander === undefined
    ? []
    : [
        {
          key: "sparky_commander_instructions",
          text: buildCommanderInstructions(thread.commander),
          everyTurn: true,
        },
      ];
}

/** Everything a compaction dropped, as one message for a turn that is still running. */
export function commanderCompactionPrompt(thread: CommanderThread): string | undefined {
  return commanderPromptContext(thread, [
    ...commanderCompactionContext(thread),
    ...commanderTurnContext(thread),
  ]);
}
