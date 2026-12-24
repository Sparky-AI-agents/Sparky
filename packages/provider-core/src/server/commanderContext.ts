import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderCapabilities,
} from "@sparky/contracts";
import { COMMANDER_TURN_REMINDER, isCommanderThread } from "@sparky/shared/commanderChat";
import { commanderNotesContext } from "@sparky/shared/commanders";

import type { ProviderAdapterTurnInput } from "./ProviderAdapter.ts";

export type AppContext = NonNullable<ProviderAdapterTurnInput["appContext"]>;
export type AppContextEntry = AppContext[number];

type CommanderThread = Pick<OrchestrationV2AppThread, "id" | "commanderNotes">;

/** A Commander works only through Sparky's tools, so a provider that cannot call them cannot run one. */
export const canRunCommander = (
  capabilities: Pick<OrchestrationV2ProviderCapabilities, "tools">,
): boolean => capabilities.tools.supportsMcpTools;

/** What the Commander's thread is told with every turn and every message sent during one. */
export function commanderTurnEntries(thread: CommanderThread): AppContext {
  if (!isCommanderThread(thread)) return [];
  const notes = commanderNotesContext(thread.commanderNotes ?? []);
  return [
    // The rule goes with every turn and message, and holds after a provider rebuilds its context.
    { key: "sparky_commander_turn", text: COMMANDER_TURN_REMINDER, everyTurn: true },
    ...(notes === undefined ? [] : [{ key: "sparky_commander_notes", text: notes }]),
  ];
}

/** Entries an app wrote are marked external, so the model reads them as quoted input. */
export function formatAppContextEntry(entry: AppContextEntry): string {
  if (entry.everyTurn) return `<${entry.key}>${entry.text}</${entry.key}>`;
  const updatedAt = entry.updatedAt === undefined ? "" : ` updated_at="${entry.updatedAt}"`;
  return `<external_${entry.key}${updatedAt}>${entry.text}</external_${entry.key}>`;
}

/**
 * The context block for adapters that keep no record of what the conversation was told. Sending all
 * of it each time needs no compaction signal. Only the Commander's thread gets it.
 */
export function commanderPromptContext(
  thread: Pick<OrchestrationV2AppThread, "id">,
  appContext: AppContext | undefined,
): string | undefined {
  if (!isCommanderThread(thread) || appContext === undefined || appContext.length === 0) {
    return undefined;
  }
  return appContext.map(formatAppContextEntry).join("\n");
}

/** Goes last, so a prompt still opens with the user's words. */
export function withCommanderPromptContext(
  prompt: string,
  thread: Pick<OrchestrationV2AppThread, "id">,
  appContext: AppContext | undefined,
): string {
  const context = commanderPromptContext(thread, appContext);
  if (context === undefined) return prompt;
  return prompt.length === 0 ? context : `${prompt}\n\n${context}`;
}

/** Everything a compaction dropped, as one message for a turn that is still running. */
export function commanderCompactionPrompt(thread: CommanderThread): string | undefined {
  return commanderPromptContext(thread, commanderTurnEntries(thread));
}
