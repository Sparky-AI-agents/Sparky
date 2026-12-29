import type { OrchestrationV2MadeKind } from "@sparky/contracts";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  MusicIcon,
  type LucideIcon,
} from "lucide-react";

export type MadeKindFilter = "all" | OrchestrationV2MadeKind;

export const MADE_KIND_ICONS: Readonly<Record<OrchestrationV2MadeKind, LucideIcon>> = {
  video: FilmIcon,
  image: ImageIcon,
  audio: MusicIcon,
  app: AppWindowIcon,
  document: FileTextIcon,
  web: GlobeIcon,
};

export function useMadeKindLabels(): Readonly<Record<OrchestrationV2MadeKind, string>> {
  const gt = useGT();
  return {
    video: gt`Video`,
    image: gt`Picture`,
    audio: gt`Sound`,
    app: gt`App or game`,
    document: gt`Document`,
    web: gt`Web page`,
  };
}
