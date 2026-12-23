function resolveConfigValue(envSource, key, fallback) {
  const raw = envSource?.[key];
  return typeof raw === "string" && raw.trim() ? raw.trim() : fallback;
}

export function createAppConfig(
  envSource = typeof import.meta !== "undefined" ? import.meta.env : undefined
) {
  const name = resolveConfigValue(envSource, "VITE_APP_NAME", "Focus Studio");
  const shortName = resolveConfigValue(
    envSource,
    "VITE_APP_SHORT_NAME",
    name.split(/\s+/)[0] || "Focus"
  );
  const logoLetter = resolveConfigValue(
    envSource,
    "VITE_APP_LOGO_LETTER",
    shortName.charAt(0).toUpperCase() || "F"
  );

  return {
    name,
    shortName,
    tagline: resolveConfigValue(
      envSource,
      "VITE_APP_TAGLINE",
      "Engineered for deep focus and structured momentum."
    ),
    description: resolveConfigValue(
      envSource,
      "VITE_APP_DESCRIPTION",
      "Experience a desktop-grade workflow designed to eliminate friction. High-performance timers, distraction blocking, and real-time behavioral analytics in one unified interface."
    ),
    version: resolveConfigValue(envSource, "VITE_APP_VERSION", "v2.1.1"),
    company: resolveConfigValue(
      envSource,
      "VITE_COMPANY_NAME",
      "Focus Productivity Labs"
    ),
    year: new Date().getFullYear(),
    logoLetter,
    supportEmail: resolveConfigValue(
      envSource,
      "VITE_SUPPORT_EMAIL",
      "support@example.com"
    ),
  };
}

export const APP_CONFIG = createAppConfig();

export default APP_CONFIG;
