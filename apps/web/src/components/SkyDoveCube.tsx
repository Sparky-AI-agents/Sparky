import { SKYDOVE_CUBE_FACES } from "@sparky/contracts";
import type { SVGProps } from "react";

/** SkyDove's cube, in the surrounding text color. */
export function SkyDoveCube(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="currentColor">
      {SKYDOVE_CUBE_FACES.map((face) => (
        <path key={face.d} d={face.d} opacity={face.opacity} />
      ))}
    </svg>
  );
}
