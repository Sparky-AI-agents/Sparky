import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import type { EnvironmentId, ExecutionEnvironmentDescriptor } from "@sparky/contracts";

import { resolveDirectBearerWebSocketConnection, resolveRemoteWebSocketConnectionUrl } from "./remote.ts";
import { mapRemoteEnvironmentError, environmentMismatchError } from "../connection/errors.ts";
import {
  type ConnectionAttemptError,
  type PreparedHttpAuthorization,
} from "../connection/model.ts";
import { isNearbyAddress } from "../connection/routes.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";

export interface AuthorizedRemoteEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly httpBaseUrl: string;
  readonly socketUrl: string;
  readonly socketHeaders?: Readonly<Record<string, string>>;
  readonly httpAuthorization: PreparedHttpAuthorization;
  readonly descriptor?: ExecutionEnvironmentDescriptor;
}

export interface RemoteEnvironmentAuthorizationOptions {
  /**
   * Send Bearer authorization directly on the WebSocket upgrade instead of minting a ticket first.
   * Only enable when the runtime `Socket.WebSocketConstructor` accepts a `{ headers }` options object.
   */
  readonly directWebSocketHeaders?: boolean;
}

export class RemoteEnvironmentAuthorization extends Context.Service<
  RemoteEnvironmentAuthorization,
  {
    readonly authorizeBearer: (input: {
      readonly expectedEnvironmentId: EnvironmentId;
      readonly httpBaseUrl: string;
      readonly wsBaseUrl: string;
      readonly bearerToken: string;
    }) => Effect.Effect<AuthorizedRemoteEnvironment, ConnectionAttemptError>;
    /**
     * Lets the next direct authorization of this address skip its own descriptor
     * read. Kept only where the address reaches the same machine on every network.
     */
    readonly rememberCheckedDescriptor: (
      httpBaseUrl: string,
      descriptor: Option.Option<ExecutionEnvironmentDescriptor>,
      keepsItsHost: boolean,
    ) => Effect.Effect<void>;
  }
>()("@sparky/client-runtime/authorization/service/RemoteEnvironmentAuthorization") {}

const CHECKED_DESCRIPTOR_TTL_NANOS = 5_000_000_000n;
// A loopback or LAN host answers well inside this, so a dead one frees its attempt sooner.
const NEARBY_DESCRIPTOR_TIMEOUT_MS = 3_000;

const makeWithOptions = Effect.fn("RemoteEnvironmentAuthorization.make")(function* (
  options: RemoteEnvironmentAuthorizationOptions = {},
) {
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const httpClient = yield* HttpClient.HttpClient;

  // A route or host check hands its descriptor to the connect it leads to, once,
  // so the connect skips a round trip. Only over HTTPS or loopback: any other
  // plain http address can belong to another machine after a network change.
  const checkedDescriptors = new Map<
    string,
    { readonly descriptor: ExecutionEnvironmentDescriptor; readonly at: bigint }
  >();

  /** A saved LAN address can belong to another machine on a different network. */
  const verifyDirectEndpoint = Effect.fn("clientRuntime.connection.remote.verifyDirectEndpoint")(
    function* (input: {
      readonly expectedEnvironmentId: EnvironmentId;
      readonly httpBaseUrl: string;
    }) {
      const checked = checkedDescriptors.get(input.httpBaseUrl);
      checkedDescriptors.delete(input.httpBaseUrl);
      // A remembered mismatch still reads again, so a host that answers for the
      // right environment a moment later is not blocked.
      const descriptor =
        checked !== undefined &&
        checked.descriptor.environmentId === input.expectedEnvironmentId &&
        (yield* Clock.monotonicTimeNanos) - checked.at <= CHECKED_DESCRIPTOR_TTL_NANOS
          ? checked.descriptor
          : yield* fetchRemoteEnvironmentDescriptor({
              httpBaseUrl: input.httpBaseUrl,
              ...(isNearbyAddress(input.httpBaseUrl)
                ? { timeoutMs: NEARBY_DESCRIPTOR_TIMEOUT_MS }
                : {}),
            }).pipe(
              Effect.mapError(mapRemoteEnvironmentError),
              Effect.provideService(HttpClient.HttpClient, httpClient),
            );
      if (descriptor.environmentId !== input.expectedEnvironmentId) {
        return yield* environmentMismatchError({
          expected: input.expectedEnvironmentId,
          actual: descriptor.environmentId,
        });
      }
      return descriptor;
    },
  );

  const authorizeBearer = Effect.fn("clientRuntime.connection.remote.authorizeBearer")(
    function* (input: {
      readonly expectedEnvironmentId: EnvironmentId;
      readonly httpBaseUrl: string;
      readonly wsBaseUrl: string;
      readonly bearerToken: string;
    }) {
      const descriptor = yield* verifyDirectEndpoint(input);
      const socket =
        options.directWebSocketHeaders === true
          ? yield* resolveDirectBearerWebSocketConnection({
              wsBaseUrl: input.wsBaseUrl,
              bearerToken: input.bearerToken,
              clientMetadata: presentation.metadata,
            })
          : {
              socketUrl: yield* resolveRemoteWebSocketConnectionUrl({
                wsBaseUrl: input.wsBaseUrl,
                httpBaseUrl: input.httpBaseUrl,
                bearerToken: input.bearerToken,
                clientMetadata: presentation.metadata,
              }).pipe(
                Effect.mapError(mapRemoteEnvironmentError),
                Effect.provideService(HttpClient.HttpClient, httpClient),
              ),
            };
      return {
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        httpBaseUrl: input.httpBaseUrl,
        ...socket,
        descriptor,
        httpAuthorization: {
          _tag: "Bearer" as const,
          token: input.bearerToken,
        },
      } satisfies AuthorizedRemoteEnvironment;
    },
  );

  return RemoteEnvironmentAuthorization.of({
    authorizeBearer,
    rememberCheckedDescriptor: Effect.fnUntraced(function* (httpBaseUrl, descriptor, keepsItsHost) {
      if (Option.isNone(descriptor) || !keepsItsHost) {
        checkedDescriptors.delete(httpBaseUrl);
        return;
      }
      checkedDescriptors.set(httpBaseUrl, {
        descriptor: descriptor.value,
        at: yield* Clock.monotonicTimeNanos,
      });
    }),
  });
});

export const layerWithOptions = (options: RemoteEnvironmentAuthorizationOptions = {}) =>
  Layer.effect(RemoteEnvironmentAuthorization, makeWithOptions(options));

export const layer = layerWithOptions();

