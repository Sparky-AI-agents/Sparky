// Keydown handlers read this on every key, so a mount count replaces a document query.
const mountedModelPickers = new WeakMap<Document, number>();
const listeners = new Set<() => void>();
export function isModelPickerOpen(doc = globalThis.document): boolean {
  return (mountedModelPickers.get(doc) ?? 0) > 0;
}

export function subscribeToModelPickerVisibility(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
