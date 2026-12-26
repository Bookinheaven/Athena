import { describe, it, expect } from "vitest";
import { createAppConfig } from "../branding.js";

describe("Frontend Configurable Branding", () => {
  it("falls back to generic product-neutral defaults when Vite env vars are unset", () => {
    const config = createAppConfig({});

    expect(config.name).toBe("Focus Studio");
    expect(config.shortName).toBe("Focus");
    expect(config.logoLetter).toBe("F");
    expect(config.version).toBe("v2.2.0");
    expect(config.company).toBe("Focus Productivity Labs");
    expect(config.supportEmail).toBe("support@example.com");
  });

  it("reads configured VITE_APP_* branding overrides without exposing server secrets", () => {
    const config = createAppConfig({
      VITE_APP_NAME: "Northstar Workspace",
      VITE_COMPANY_NAME: "Northstar Labs",
      VITE_SUPPORT_EMAIL: "help@northstar.example",
      DATABASE_URL: "postgresql://secret",
      SESSION_HMAC_SECRET: "super-secret",
    });

    expect(config.name).toBe("Northstar Workspace");
    expect(config.shortName).toBe("Northstar");
    expect(config.logoLetter).toBe("N");
    expect(config.company).toBe("Northstar Labs");
    expect(config.supportEmail).toBe("help@northstar.example");
    expect(JSON.stringify(config)).not.toContain("postgresql://secret");
    expect(JSON.stringify(config)).not.toContain("super-secret");
  });
});
