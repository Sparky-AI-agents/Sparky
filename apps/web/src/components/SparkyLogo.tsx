import { useId, type SVGProps } from "react";

// Inlined so the mark draws without a request; 256px covers the largest render at 3x density.
import logoUrl from "../assets/sparky-logo-mask-256.png?inline";

/** The Sparky cube, masked from the artwork's alpha so it follows the surrounding text color. */
export function SparkyLogo(props: SVGProps<SVGSVGElement>) {
  const maskId = `sparky-logo-${useId().replaceAll(":", "")}`;

  return (
    <svg {...props} viewBox="0 0 1024 1024" fill="none">
      <defs>
        <mask id={maskId} style={{ maskType: "alpha" }}>
          <image href={logoUrl} width="1024" height="1024" />
        </mask>
      </defs>
      <rect width="1024" height="1024" fill="currentColor" mask={`url(#${maskId})`} />
    </svg>
  );
}
