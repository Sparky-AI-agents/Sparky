import {
  DESKTOP_WORKING_AGENTS_PATH,
  currentDesktopBootstrapToken,
} from "@sparky/shared/desktopBootstrapToken";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Mac from "effect/crypto/Mac";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as DesktopObservability from "../app/DesktopObservability.ts";
import * as DesktopBackendPool from "./DesktopBackendPool.ts";

const { logWarning: logWorkingAgentsWarning } =
  DesktopObservability.makeComponentLogger("desktop-working-agents");

// A quit waits for this, so a stuck server must not hold it up.
const READ_TIMEOUT = Duration.seconds(1);

const decodeCount = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Number));

class DesktopWorkingAgentsUnavailableError extends Schema.TaggedError<DesktopWorkingAgentsUnavailableError>()(
  "DesktopWorkingAgentsUnavailableError",
  {
    instanceId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Could not read the working agent count from backend "${this.instanceId}".`;
  }
}

export class DesktopWorkingAgents extends Context.Service<
  DesktopWorkingAgents,
  {
    /** Agents working on the servers this app runs; none when no server could say in time. */
    readonly count: Effect.Effect<Option.Option<number>>;
  }
>()("@sparky/desktop/backend/DesktopWorkingAgents") {}

const make = Effect.gen(function* () {
  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const httpClient = yield* HttpClient.HttpClient;
  const mac = yield* Mac.Mac;

  const readInstance = Effect.fn("desktop.workingAgents.readInstance")(function* (
    instance: DesktopBackendPool.DesktopBackendInstance,
  ) {
    const configOption = yield* instance.currentConfig;
    const secret = Option.isSome(configOption)
      ? configOption.value.bootstrap.desktopBootstrapSecret
      : undefined;
    if (Option.isNone(configOption) || secret === undefined) {
      return yield* new DesktopWorkingAgentsUnavailableError({
        instanceId: instance.id,
        cause: "no backend config or bootstrap secret",
      });
    }
    const token = yield* currentDesktopBootstrapToken(secret, yield* Clock.currentTimeMillis).pipe(
      Effect.provideService(Mac.Mac, mac),
    );
    const request = HttpClientRequest.get(
      new URL(DESKTOP_WORKING_AGENTS_PATH, configOption.value.httpBaseUrl),
    ).pipe(HttpClientRequest.setHeader("authorization", `Bearer ${token}`));
    const response = yield* httpClient
      .execute(request)
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    return yield* response.text.pipe(Effect.flatMap(decodeCount));
  });

  const countInstance = Effect.fn("desktop.workingAgents.countInstance")(function* (
    instance: DesktopBackendPool.DesktopBackendInstance,
  ) {
    return yield* readInstance(instance).pipe(
      Effect.timeout(READ_TIMEOUT),
      Effect.map(Option.some),
      Effect.catch((cause) =>
        logWorkingAgentsWarning("could not read working agents from backend", {
          instanceId: instance.id,
          cause,
        }).pipe(Effect.as(Option.none<number>())),
      ),
    );
  });

  const count = Effect.gen(function* () {
    const instances = yield* pool.list;
    const ready = yield* Effect.filter(instances, (instance) =>
      instance.snapshot.pipe(Effect.map((snapshot) => snapshot.ready)),
    );
    const counts = yield* Effect.forEach(ready, countInstance, { concurrency: "unbounded" });
    const total = counts.reduce((sum, value) => sum + Option.getOrElse(value, () => 0), 0);
    if (total > 0) return Option.some(total);
    return counts.some(Option.isNone) ? Option.none<number>() : Option.some(0);
  }).pipe(Effect.withSpan("desktop.workingAgents.count"));

  return DesktopWorkingAgents.of({ count });
});

export const layer = Layer.effect(DesktopWorkingAgents, make);
