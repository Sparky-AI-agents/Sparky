import type { CommanderPicture } from "@sparky/contracts";
import commander from "../assets/commanders/commander.webp";
import planner from "../assets/commanders/planner.webp";
import architect from "../assets/commanders/architect.webp";
import uiDesigner from "../assets/commanders/ui-designer.webp";
import programmer from "../assets/commanders/programmer.webp";
import debuggerPicture from "../assets/commanders/debugger.webp";
import codeReviewer from "../assets/commanders/code-reviewer.webp";
import qaTester from "../assets/commanders/qa-tester.webp";
import securityEngineer from "../assets/commanders/security-engineer.webp";
import databaseEngineer from "../assets/commanders/database-engineer.webp";
import devopsEngineer from "../assets/commanders/devops-engineer.webp";
import mobileDeveloper from "../assets/commanders/mobile-developer.webp";
import dataAnalyst from "../assets/commanders/data-analyst.webp";
import technicalWriter from "../assets/commanders/technical-writer.webp";
import supportAgent from "../assets/commanders/support-agent.webp";
import researcher from "../assets/commanders/researcher.webp";
import { cn } from "~/lib/utils";

const PICTURE_URLS: Record<CommanderPicture, string> = {
  commander,
  planner,
  architect,
  "ui-designer": uiDesigner,
  programmer,
  debugger: debuggerPicture,
  "code-reviewer": codeReviewer,
  "qa-tester": qaTester,
  "security-engineer": securityEngineer,
  "database-engineer": databaseEngineer,
  "devops-engineer": devopsEngineer,
  "mobile-developer": mobileDeveloper,
  "data-analyst": dataAnalyst,
  "technical-writer": technicalWriter,
  "support-agent": supportAgent,
  researcher,
};

/** A Commander's picture at a fixed square size. Static on purpose: a list of them repaints nothing. */
export function CommanderAvatar({
  picture,
  name,
  size,
  className,
}: {
  readonly picture: CommanderPicture;
  readonly name: string;
  readonly size: number;
  readonly className?: string;
}) {
  return (
    <img
      src={PICTURE_URLS[picture]}
      alt={name}
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      className={cn("shrink-0 rounded-sm", className)}
    />
  );
}
