import {
  getEnvironmentSpeechStatus,
  requireCloudSpeechKey,
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
} from "@sparky/client-runtime/voice-input";
import { encodeSpeechPcm16, resolveSpeechVocabulary } from "@sparky/shared/speech";

import { getClientSettings } from "~/hooks/useSettings";
import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "~/speech/appleSpeech";
import { chooseRecordingMicrophone } from "~/speech/browserMicrophones";
import workletUrl from "~/speech/pcmWorklet.ts?worker&url";
import { requestMicrophone } from "~/speech/requestMicrophone";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import type { useVoiceTranscriptionDestination } from "~/speech/useEnvironmentSpeechInput";
import { bindAudioGrant } from "~/speech/voiceConsent";

type GameModeVoiceDestination = Pick<
  ReturnType<typeof useVoiceTranscriptionDestination>,
  "grantId" | "prepared" | "cloudProvider" | "cloudModel" | "onDevice"
>;

export type Transcribe = (samples: Float32Array<ArrayBuffer>) => Promise<string>;

/** Whether the user's chosen dictation destination could transcribe at all. */
export function hasVoiceDestination(destination: GameModeVoiceDestination): boolean {
  if (!destination.grantId) return false;
  if (destination.onDevice) return true;
  if (destination.cloudProvider === "openrouter" && !destination.cloudModel) return false;
  return destination.prepared !== null;
}

/** Asks the destination whether it is ready: a key is saved, or a model is downloaded. */
export async function checkVoiceDestination(
  destination: GameModeVoiceDestination,
): Promise<boolean> {
  if (!hasVoiceDestination(destination)) return false;
  const { prepared, cloudProvider, onDevice } = destination;
  if (onDevice || !prepared) return onDevice === true;
  try {
    if (cloudProvider) {
      await runEnvironmentSpeech(requireCloudSpeechKey(prepared, cloudProvider));
      return true;
    }
    const status = await runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared));
    return status.supported && status.state !== "missing-model";
  } catch {
    return false;
  }
}

// Online speech is tried first and the local model is the backup. The first text back wins. A local
// answer with no text is the answer: online speech makes up words out of silence. After an online
// failure, only the local model is used for a minute.
const ONLINE_PAUSE_MS = 60_000;
let onlinePausedUntil = 0;

function onlineFirst(local: () => Promise<string>, online: () => Promise<string>): Promise<string> {
  if (Date.now() < onlinePausedUntil) return local();
  return new Promise((resolve) => {
    let answered = false;
    const answer = (text: string) => {
      if (answered) return;
      answered = true;
      resolve(text.trim());
    };
    void local().then(answer, () => answer(""));
    void online().then(
      (text) => {
        if (text.trim() !== "") answer(text);
      },
      () => {
        onlinePausedUntil = Date.now() + ONLINE_PAUSE_MS;
      },
    );
  });
}

/** Sends speech where dictation already sends it, under the same consent. */
export function transcriberFor(destination: GameModeVoiceDestination): Transcribe | null {
  const { grantId, prepared, cloudProvider, cloudModel, onDevice } = destination;
  if (!grantId || !hasVoiceDestination(destination)) return null;
  const hasAudioConsent = bindAudioGrant(grantId);
  const options = () => {
    const settings = getClientSettings();
    const { speechCustomWords } = resolveSpeechVocabulary({
      personal: settings.speechCustomWords,
      project: [],
    });
    return {
      speechLanguage: settings.speechLanguage,
      speechTranslateToEnglish: settings.speechTranslateToEnglish,
      speechCustomWords,
      speechRemoveFillerWords: settings.speechRemoveFillerWords,
      speechSilenceFiltering: settings.speechSilenceFiltering,
    };
  };

  return async (samples) => {
    if (!hasAudioConsent()) return "";
    if (onDevice) {
      const appleSpeech = window.desktopBridge?.appleSpeech;
      if (!appleSpeech) throw new Error("Apple Speech is not available.");
      const prepared = await appleSpeech.prepare(
        resolveAppleSpeechLocale(
          readAppleSpeechLocales(),
          getClientSettings().speechLanguage,
          window.desktopBridge?.getPreferredSystemLanguages?.() ?? [],
        ) ?? navigator.language,
      );
      if (!prepared.ok) throw new Error("Apple Speech could not prepare.");
      const result = await appleSpeech.transcribe({
        locale: prepared.value,
        pcm: new Uint8Array(samples.buffer),
      });
      if (!result.ok) throw new Error("Apple Speech could not transcribe.");
      return result.value;
    }
    if (!prepared) return "";
    const pcm = prepared.descriptor?.capabilities.voicePcm16
      ? { s16le: encodeSpeechPcm16(samples) }
      : new Uint8Array(samples.buffer);
    if (cloudProvider === "groq") {
      return onlineFirst(
        () =>
          runEnvironmentSpeech(
            transcribeEnvironmentPcm(prepared, pcm, options(), hasAudioConsent),
          ).then((result) => result.text),
        () =>
          runEnvironmentSpeech(
            transcribeCloudPcm(
              prepared,
              cloudProvider,
              pcm,
              options(),
              hasAudioConsent,
              cloudModel,
            ),
          ).then((result) => result.text),
      );
    }
    const result = await runEnvironmentSpeech(
      cloudProvider
        ? transcribeCloudPcm(prepared, cloudProvider, pcm, options(), hasAudioConsent, cloudModel)
        : transcribeEnvironmentPcm(prepared, pcm, options(), hasAudioConsent),
    );
    return result.text;
  };
}

// The capture worklet posts 100 ms chunks of 16 kHz mono audio.
const LOUD_RMS = 0.012;
const PREROLL_CHUNKS = 3;
const PAUSE_CHUNKS = 10;
const MAX_CHUNKS = 200;
const MIN_LOUD_CHUNKS = 3;

/**
 * Listens until stopped and transcribes one utterance at a time, so each line has its own time.
 * Silence is never sent, and audio is dropped as soon as it has been transcribed.
 */
export async function startSpeechCapture(input: {
  readonly transcribe: Transcribe;
  readonly onText: (spokenAt: number, text: string) => void;
  readonly onError: () => void;
}) {
  const stream = await requestMicrophone(await chooseRecordingMicrophone());
  const context = new AudioContext();
  const release = () => {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  };
  let node: AudioWorkletNode;
  try {
    await context.audioWorklet.addModule(workletUrl);
    node = new AudioWorkletNode(context, "sparky-pcm-capture", { channelCount: 1 });
    context.createMediaStreamSource(stream).connect(node);
    // The processor emits silence, keeping the graph active without microphone playback.
    node.connect(context.destination);
    await context.resume();
  } catch (error) {
    release();
    throw error;
  }

  let chunks: Float32Array<ArrayBuffer>[] = [];
  let loud = 0;
  let quiet = 0;
  let spokenAt = 0;
  let queue = Promise.resolve();
  const flush = () => {
    if (loud >= MIN_LOUD_CHUNKS) {
      const samples = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
      let offset = 0;
      for (const chunk of chunks) {
        samples.set(chunk, offset);
        offset += chunk.length;
      }
      const at = spokenAt;
      queue = queue
        .then(() => input.transcribe(samples))
        .then((text) => {
          if (text.trim()) input.onText(at, text.trim());
        })
        .catch(input.onError);
    }
    chunks = [];
    loud = 0;
    quiet = 0;
  };
  const push = (chunk: Float32Array<ArrayBuffer>) => {
    let energy = 0;
    for (const sample of chunk) energy += sample * sample;
    const isLoud = Math.sqrt(energy / Math.max(1, chunk.length)) >= LOUD_RMS;
    chunks.push(chunk);
    if (loud === 0) {
      if (!isLoud) {
        // Kept so the first syllable is not clipped.
        if (chunks.length > PREROLL_CHUNKS) chunks.shift();
        return;
      }
      spokenAt = Date.now() - chunks.length * 100;
    }
    if (isLoud) loud += 1;
    quiet = isLoud ? 0 : quiet + 1;
    if (quiet >= PAUSE_CHUNKS || chunks.length >= MAX_CHUNKS) flush();
  };

  let flushed: (() => void) | undefined;
  node.port.onmessage = ({
    data,
  }: MessageEvent<Float32Array<ArrayBuffer> | number | "stopped">) => {
    if (data === "stopped") flushed?.();
    else if (typeof data !== "number") push(data);
  };
  for (const track of stream.getTracks()) {
    track.addEventListener("ended", input.onError, { once: true });
  }
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
  node.port.postMessage("start");

  return {
    /** Releases the microphone, then resolves once the last words are transcribed. */
    stop: async () => {
      const tail = new Promise<void>((resolve) => {
        flushed = resolve;
        window.setTimeout(resolve, 2_000);
      });
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      node.port.postMessage("stop");
      await tail;
      node.disconnect();
      node.port.close();
      release();
      flush();
      await queue;
    },
  };
}
