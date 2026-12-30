import { T, useGT } from "gt-react";

import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { SkyDoveSettingsSection } from "./SkyDoveSettingsSection";

/** SkyDove's own page. Only the Sparky desktop app on Windows can run it. */
export function SkyDoveSettingsPage() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      {window.desktopBridge?.skyDove ? (
        <SkyDoveSettingsSection />
      ) : (
        <SettingsSection id="skydove" title={gt`SkyDove`}>
          <p className="px-4 py-4 text-sm text-muted-foreground">
            <T>SkyDove runs in the Sparky desktop app on Windows.</T>
          </p>
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}
