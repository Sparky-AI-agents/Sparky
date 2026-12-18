import type * as Effect from "effect/Effect";

/**
 * Local handler work keeps the local trace. The relay tracer that once exported other spans is
 * gone, so there is nothing to route around and the wrapper is the identity.
 */
export const traceLocalHandlerWork = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => effect;
