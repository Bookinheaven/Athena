import React from "react";
import { PageContainer, PageHeader } from "@/components/layout";
import { AboutSettings } from "@/features/settings";
import { APP_CONFIG } from "@/config/branding";

export default function About() {
  return (
    <PageContainer maxWidth="6xl" className="space-y-6">
      <PageHeader
        title="About"
        description={`App version and recent updates for ${APP_CONFIG.name}.`}
      />

      <AboutSettings />
    </PageContainer>
  );
}
