import { CLOUD_SPEECH_PROVIDER_NAMES, type CloudSpeechProvider } from "@sparky/contracts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** @public */
export function cloudSpeechDisclosure(
  provider: CloudSpeechProvider,
  environment: string,
  resolve: M = mSource,
) {
  return provider === "openrouter"
    ? resolve(
        msg`After you stop, ${{ environment }} sends the recording to OpenRouter. OpenRouter chooses who runs your model. Sparky requests zero data retention; your OpenRouter account may allow safety retention.`,
      )
    : provider === "groq"
      ? resolve(
          msg`After you stop, ${{ environment }} sends your recording and the names SkyDove and Sparky to Groq. Groq's free plan allows about 10 requests a minute and 100 a day; when it is busy, the local model is used.`,
        )
      : resolve(
          msg`After you stop, ${{ environment }} sends your recording and vocabulary hints, including project names, to ${{ provider: CLOUD_SPEECH_PROVIDER_NAMES[provider] }}.`,
        );
}
