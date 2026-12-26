import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), "utf8");
}

const AUTH_FILES = [
  "pages/common/auth/AuthLayout.jsx",
  "pages/common/auth/pages/SignIn.jsx",
  "pages/common/auth/pages/SignUp.jsx",
  "pages/common/auth/pages/ForgotPassword.jsx",
  "pages/common/auth/pages/OTPVerification.jsx",
  "pages/common/auth/pages/ResetPassword.jsx",
];

describe("Slice 3 — Authentication theme consistency, copy & polish", () => {
  it("uses semantic Athena theme tokens and removes hardcoded light/dark neutral/hex colors across all auth files", () => {
    for (const rel of AUTH_FILES) {
      const src = readSrc(rel);
      expect(src, `${rel} should not hardcode bg-white`).not.toContain("bg-white");
      expect(src, `${rel} should not hardcode #0c0c0e`).not.toContain("#0c0c0e");
      expect(src, `${rel} should not hardcode #09090b`).not.toContain("#09090b");
      expect(src, `${rel} should not hardcode text-neutral-`).not.toContain("text-neutral-");
      expect(src, `${rel} should not hardcode border-neutral-`).not.toContain("border-neutral-");
      expect(src, `${rel} should not hardcode bg-neutral-`).not.toContain("bg-neutral-");
      expect(src, `${rel} should not hardcode border-red-`).not.toContain("border-red-");
      expect(src, `${rel} should not hardcode text-red-`).not.toContain("text-red-");
      expect(src, `${rel} should use semantic tokens`).toMatch(/bg-background|bg-card/);
      expect(src, `${rel} should use text-foreground`).toContain("text-foreground");
      expect(src, `${rel} should use text-muted-foreground`).toContain("text-muted-foreground");
    }

    const appSrc = readSrc("App.jsx");
    expect(appSrc).toContain("bg-background text-foreground");
    expect(appSrc).not.toContain("dark:bg-[#0c0c0e]");
  });

  it("removes unverified static metrics and irrelevant shortcut claims from AuthLayout showcase", () => {
    const src = readSrc("pages/common/auth/AuthLayout.jsx");
    expect(src).not.toContain("LATENCY");
    expect(src).not.toContain("16ms");
    expect(src).not.toContain("AES-256-GCM");
    expect(src).not.toContain("Operational");
    expect(src).not.toContain("animate-pulse");
    expect(src).not.toContain("Command Palette");
    expect(src).not.toContain("FOR SHORTCUTS");
    expect(src).toContain("Daily planning");
    expect(src).toContain("Focused sessions");
    expect(src).toContain("Session history");
  });

  it("updates SignIn primary action copy from 'Continue with Email' to 'Sign in'", () => {
    const src = readSrc("pages/common/auth/pages/SignIn.jsx");
    expect(src).not.toContain("Continue with Email");
    expect(src).toContain("<span>Sign in</span>");
  });

  it("removes dead href='#' legal links and unnecessary frontend-only terms consent checkbox from SignUp", () => {
    const src = readSrc("pages/common/auth/pages/SignUp.jsx");
    expect(src).not.toContain('href="#"');
    expect(src).not.toContain("Terms of Service");
    expect(src).not.toContain("Privacy Policy");
    expect(src).not.toContain("agreeToTerms");
    expect(src).toContain("validateUsername(formData.username)");
    expect(src).toContain("validateEmail(formData.email)");
    expect(src).toContain("validatePassword(formData.password)");
    expect(src).toContain("validateFullName(formData.fullName)");
  });

  it("keeps natural Tab order on SignIn (identifier -> password -> toggle -> remember -> forgot password)", () => {
    const src = readSrc("pages/common/auth/pages/SignIn.jsx");
    const identifierIdx = src.indexOf('id="usernameOrEmail"');
    const passwordIdx = src.indexOf('id="password"');
    const forgotIdx = src.indexOf('to="/forgot-password"');
    expect(identifierIdx).toBeGreaterThan(-1);
    expect(passwordIdx).toBeGreaterThan(identifierIdx);
    expect(forgotIdx).toBeGreaterThan(passwordIdx);
    expect(src).toContain("focus-visible:ring-inset");
  });

  it("preserves accessibility labels and new-password autoComplete on ResetPassword and OTPVerification", () => {
    const resetSrc = readSrc("pages/common/auth/pages/ResetPassword.jsx");
    expect((resetSrc.match(/autoComplete="new-password"/g) || []).length).toBe(2);
    expect(resetSrc).toContain("aria-label={showPassword ? 'Hide password' : 'Show password'}");
    expect(resetSrc).toContain("aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}");
    expect(resetSrc).toContain("aria-pressed={showPassword}");
    expect(resetSrc).toContain("aria-pressed={showConfirmPassword}");
    expect(resetSrc).toContain("Verification digit ${index + 1}");

    const otpSrc = readSrc("pages/common/auth/pages/OTPVerification.jsx");
    expect(otpSrc).toContain("Verification digit ${index + 1}");
    expect(otpSrc).toContain('inputMode="numeric"');
  });

  it("uses responsive single-column mobile + lg split layout and motion-safe transitions", () => {
    const layoutSrc = readSrc("pages/common/auth/AuthLayout.jsx");
    expect(layoutSrc).toContain("grid-cols-1 lg:grid-cols-12");
    expect(layoutSrc).toContain("hidden lg:flex");
    expect(layoutSrc).toContain("overflow-y-auto");
    expect(layoutSrc).toContain("motion-safe:transition-colors");
  });
});
