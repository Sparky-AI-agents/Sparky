import type { BrowserTabContextRecord, EnvironmentId } from "@sparky/contracts";
import { type RefObject, useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { ThreadContextDropRef } from "./threadContextDrop.logic";

export const THREAD_CONTEXT_DROP_EVENT = "sparky-thread-context-drop";
export const BROWSER_TAB_CONTEXT_DROP_EVENT = "sparky-browser-tab-context-drop";

function useContextDropEvent<T>(
  eventName: string,
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (detail: ReadonlyArray<T>, isActive: () => boolean) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- subscribes the target element to context drop events and marks old drops inactive
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    let active = true;
    const listener = (event: Event) =>
      handleDrop((event as CustomEvent<ReadonlyArray<T>>).detail, () => active);
    target.addEventListener(eventName, listener);
    return () => {
      active = false;
      target.removeEventListener(eventName, listener);
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new environment or target ends the previous listener, so isActive reports false to drops still in flight for it.
    environmentId,
    eventName,
    targetKey,
    targetRef,
  ]);
}

export function useThreadContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, isActive: () => boolean) => void,
) {
  useContextDropEvent(THREAD_CONTEXT_DROP_EVENT, targetRef, environmentId, targetKey, onDrop);
}

export function useBrowserTabContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (records: ReadonlyArray<BrowserTabContextRecord>, isActive: () => boolean) => void,
) {
  useContextDropEvent(BROWSER_TAB_CONTEXT_DROP_EVENT, targetRef, environmentId, targetKey, onDrop);
}

const DROP_TARGET_ATTRIBUTE = "data-thread-context-drop";
const DROP_OVER_ATTRIBUTE = "data-thread-context-over";

export interface ThreadContextDragGhost {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly count: number;
}

let ghost: ThreadContextDragGhost | null = null;
const listeners = new Set<() => void>();

function setGhost(next: ThreadContextDragGhost | null) {
  if (ghost === next) return;
  ghost = next;
  for (const listener of listeners) listener();
}

export function useThreadContextDragGhost(): ThreadContextDragGhost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
    () => null,
  );
}

let overTarget: HTMLElement | null = null;

function findDropTarget(point: { x: number; y: number }): HTMLElement | null {
  return (
    document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>(`[${DROP_TARGET_ATTRIBUTE}]`) ?? null
  );
}

export function moveThreadContextDrag(
  point: { x: number; y: number },
  label: { title: string; count: number },
) {
  const target = findDropTarget(point);
  if (target !== overTarget) {
    overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
    target?.setAttribute(DROP_OVER_ATTRIBUTE, "true");
    overTarget = target;
  }
  setGhost({ x: point.x, y: point.y, ...label });
}

export function endThreadContextDrag() {
  overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
  overTarget = null;
  setGhost(null);
}

function dispatchContextDrop<T>(
  point: { x: number; y: number },
  eventName: string,
  items: ReadonlyArray<T>,
): boolean {
  const target = findDropTarget(point);
  if (!target || items.length === 0) return false;
  target.dispatchEvent(new CustomEvent(eventName, { detail: items }));
  return true;
}

export function dropThreadContext(
  point: { x: number; y: number },
  threads: ReadonlyArray<ThreadContextDropRef>,
): boolean {
  return dispatchContextDrop(point, THREAD_CONTEXT_DROP_EVENT, threads);
}

export function dropBrowserTabContext(
  point: { x: number; y: number },
  tabs: ReadonlyArray<BrowserTabContextRecord>,
): boolean {
  return dispatchContextDrop(point, BROWSER_TAB_CONTEXT_DROP_EVENT, tabs);
}

export function threadContextDropTargetProps() {
  return { [DROP_TARGET_ATTRIBUTE]: "true" } as const;
}
