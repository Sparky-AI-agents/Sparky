import { useEffect, useState } from "react";

/** Becomes true once the element has been on screen, so its thumbnail is requested only then. */
export function useSeenOnScreen<T extends Element>() {
  const [element, setElement] = useState<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (element === null || seen) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- an IntersectionObserver reports when the row scrolls into view
        setSeen(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, seen]);
  return { ref: setElement, seen };
}
