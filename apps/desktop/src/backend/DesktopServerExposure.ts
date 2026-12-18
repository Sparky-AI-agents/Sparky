import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

// The desktop backend only listens on loopback. Remote and LAN access is not part of this app.
const DESKTOP_LOOPBACK_HOST = "127.0.0.1";

export interface DesktopServerExposureBackendConfig {
  readonly port: number;
  readonly bindHost: string;
  readonly httpBaseUrl: URL;
}

interface RuntimeState {
  readonly port: number;
}

export class DesktopServerExposure extends Context.Service<
  DesktopServerExposure,
  {
    readonly backendConfig: Effect.Effect<DesktopServerExposureBackendConfig>;
    readonly configureFromSettings: (input: { readonly port: number }) => Effect.Effect<void>;
  }
>()("@sparky/desktop/backend/DesktopServerExposure") {}

const toBackendConfig = (state: RuntimeState): DesktopServerExposureBackendConfig => ({
  port: state.port,
  bindHost: DESKTOP_LOOPBACK_HOST,
  httpBaseUrl: new URL(`http://${DESKTOP_LOOPBACK_HOST}:${state.port}`),
});

/** @public */
export const make = Effect.gen(function* () {
  const stateRef = yield* Ref.make<RuntimeState>({ port: 0 });

  const backendConfig = Ref.get(stateRef).pipe(Effect.map(toBackendConfig));

  const configureFromSettings = Effect.fn("desktop.serverExposure.configureFromSettings")(
    function* ({ port }: { readonly port: number }) {
      yield* Effect.annotateCurrentSpan({ port });
      yield* Ref.set(stateRef, { port });
    },
  );

  return DesktopServerExposure.of({
    backendConfig,
    configureFromSettings,
  });
});

export const layer = Layer.effect(DesktopServerExposure, make);
