import React from "react";
import { PageContainer, PageHeader } from "@/components/layout";
import { SettingsLayout } from "@/features/settings";
import { APP_CONFIG } from "@/config/branding";

export default function Settings() {
  return (
    <PageContainer maxWidth="6xl" className="space-y-6">
      <PageHeader
        title="Settings"
        description={`Customize ${APP_CONFIG.shortName} appearance, focus cadence, audio alerts, and AI consent.`}
      />

      <SettingsLayout />
    </PageContainer>
  );
}
