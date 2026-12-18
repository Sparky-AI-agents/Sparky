import type { SVGProps } from "react";

/** The historical T3 SVG is not this product's mark. Use the same transparent artwork as the shell. */
export function SparkyWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 192 192" xmlns="http://www.w3.org/2000/svg">
      <image style={{ filter: "var(--sparky-mark-filter, none)" }} href="/icon-192x192.png" width="192" height="192" />
    </svg>
  );
}
