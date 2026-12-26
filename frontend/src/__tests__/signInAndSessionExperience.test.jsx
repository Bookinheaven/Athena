import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { resolveSafeRedirectPath } from "@/utils/authRedirect.js";

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), "utf8");
}

describe("Slice 2 — Safe post-login redirect validation", () => {
  it("preserves safe same-origin pathname, query string, and hash", () => {
    expect(resolveSafeRedirectPath("/planner")).toBe("/planner");
    expect(resolveSafeRedirectPath("/planner?tab=tasks&view=week#today")).toBe(
      "/planner?tab=tasks&view=week#today"
    );
    expect(
      resolveSafeRedirectPath({
        pathname: "/settings/ai",
        search: "?section=privacy",
        hash: "#consent",
      })
    ).toBe("/settings/ai?section=privacy#consent");
    expect(resolveSafeRedirectPath("  /focus-page?mode=zen  ")).toBe(
      "/focus-page?mode=zen"
    );
  });

  it("rejects external URLs, protocol-relative URLs, backslashes, unsafe schemes, control chars, and auth loop paths", () => {
    const unsafe = [
      undefined,
      null,
      "",
      "   ",
      "https://evil.example/planner",
      "http://evil.example",
      "//evil.example/path",
      "/\\evil.example",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/planner\r\nSet-Cookie: a=b",
      "/planner\x00evil",
      "/",
      "/login",
      "/login?from=/planner",
      "/register",
      "/verify-email",
      "/forgot-password",
      "/reset-password",
    ];
    for (const candidate of unsafe) {
      expect(resolveSafeRedirectPath(candidate)).toBe("/dashboard");
    }
  });
});

describe("Slice 2 — SignIn, OTPVerification, SignUp, ProtectedRoute & AuthLayout contracts", () => {
  it("SignIn trims identifier without discarding pasted whitespace, never trims password, locks duplicate submits, and awaits resendOTPCode", () => {
    const src = readSrc("pages/common/auth/pages/SignIn.jsx");

    // Must NOT drop pasted values containing whitespace
    expect(src).not.toContain("if (/\\s/.test(newValue)) return;");
    // Trims identifier on blur/validate/submit, never trims password
    expect(src).toContain("formData.usernameOrEmail.trim()");
    expect(src).not.toMatch(/password\s*\.trim\s*\(/);
    expect(src).toContain("usernameOrEmail: trimmedIdentifier");

    // Duplicate submit ref guard + unmount safety
    expect(src).toContain("submittingRef.current");
    expect(src).toContain("isMountedRef.current");

    // Awaits resendOTPCode inside try/catch and surfaces result to /verify-email
    expect(src).toContain("await resendOTPCode(");
    expect(src).toContain("resendSent");
    expect(src).toContain("resendError");

    // Preserves redirect destination
    expect(src).toContain("resolveSafeRedirectPath(location.state?.from, '/dashboard')");

    // One-time session expired notice
    expect(src).toContain("sessionExpiredNotice");
    expect(src).toContain("Your session expired — please sign in again.");
    expect(src).toContain("clearSessionExpiredNotice?.()");
    expect(src).toContain('role="status"');
  });

  it("SignIn provides ARIA validation attributes and visible keyboard focus on password visibility toggle", () => {
    const src = readSrc("pages/common/auth/pages/SignIn.jsx");
    expect(src).toContain("aria-invalid={Boolean(errors.usernameOrEmail)}");
    expect(src).toMatch(/aria-describedby=\{errors\.usernameOrEmail \? ['"]usernameOrEmail-error['"] : undefined\}/);
    expect(src).toContain('id="usernameOrEmail-error"');
    expect(src).toContain("aria-invalid={Boolean(errors.password)}");
    expect(src).toMatch(/aria-describedby=\{errors\.password \? ['"]password-error['"] : undefined\}/);
    expect(src).toContain('id="password-error"');
    expect(src).toContain("aria-pressed={showPassword}");
    expect(src).toContain("focus-visible:ring-2");
    expect(src).toContain("noValidate");
  });

  it("OTPVerification guards duplicate resend/submit, restarts cooldown interval, handles unmount, and surfaces success/error", () => {
    const src = readSrc("pages/common/auth/pages/OTPVerification.jsx");
    expect(src).toContain("resendInFlightRef.current");
    expect(src).toContain("submitInFlightRef.current");
    expect(src).toContain("isMountedRef.current");
    expect(src).toContain("timerIntervalRef.current");
    expect(src).toContain("startResendCooldown(60)");
    expect(src).toContain("location.state?.resendError");
    expect(src).toContain("location.state?.resendSent");
    expect(src).toContain("A new verification code has been sent to your email.");
    expect(src).toContain('role="status"');
    expect(src).toContain('role="alert"');
  });

  it("SignUp sets username and new-password autoComplete attributes and visible toggle focus rings", () => {
    const src = readSrc("pages/common/auth/pages/SignUp.jsx");
    expect(src).toContain('autoComplete="username"');
    expect((src.match(/autoComplete="new-password"/g) || []).length).toBe(2);
    expect(src).toContain("aria-pressed={showPassword}");
    expect(src).toContain("aria-pressed={showConfirmPassword}");
    expect(src).toContain("focus-visible:ring-2");
  });

  it("ProtectedRoute preserves pathname, search, and hash in location.state.from", () => {
    const src = readSrc("components/ProtectedRoute.jsx");
    expect(src).toContain("useLocation");
    expect(src).toContain("location.pathname");
    expect(src).toContain("location.search");
    expect(src).toContain("location.hash");
    expect(src).toContain("state={{ from }}");
  });

  it("AuthLayout waits for auth loading before rendering Login and honors safe redirect destinations", () => {
    const src = readSrc("pages/common/auth/AuthLayout.jsx");
    expect(src).toContain("if (loading && !isIntentionalAuthFlow)");
    expect(src).toContain("<LoadingSpinner />");
    expect(src).toContain("resolveSafeRedirectPath(location.state?.from, '/dashboard')");
  });

  it("AuthContext only raises sessionExpiredNotice on 401 when a user was previously active and not during voluntary logout", () => {
    const src = readSrc("../contexts/AuthContext.jsx");
    expect(src).toContain("const hadActiveUser = Boolean(userRef.current?.id);");
    expect(src).toContain("const isVoluntaryLogout = Boolean(logoutInFlightRef.current);");
    expect(src).toContain("if (hadActiveUser && !isVoluntaryLogout)");
    expect(src).toContain("setSessionExpiredNotice(true)");
    expect(src).toContain("setSessionExpiredNotice(false)");
    expect(src).toContain("clearSessionExpiredNotice");
  });
});
