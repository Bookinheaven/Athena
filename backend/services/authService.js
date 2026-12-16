import crypto from "crypto";
import { getDrizzleDb } from "../db/index.js";
import userRepository from "../repositories/userRepository.js";
import streakRepository from "../repositories/streakRepository.js";
import authSessionRepository from "../repositories/authSessionRepository.js";
import sessionStore from "../infrastructure/redis/sessionStore.js";
import EmailService from "./emailService.js";
import otpStore, {
  computeOtpHmac,
  verifyOtpHmacConstantTime,
} from "../infrastructure/redis/otpStore.js";
import sessionAuthService from "./sessionAuthService.js";

function createServiceError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

class AuthService {
  static generateOTP() {
    return crypto.randomInt(100000, 1000000).toString();
  }

  static hashOTP(otp, { purpose = "verify", email = "" } = {}) {
    return computeOtpHmac({ purpose, email, otp });
  }

  static verifyOTPHash(storedHash, plainOtp, { purpose = "verify", email = "" } = {}) {
    return verifyOtpHmacConstantTime({
      storedHash,
      purpose,
      email,
      otp: plainOtp,
    });
  }

  static async registerUser(userData) {
    const { username, email, password, fullName } = userData;
    const usernameLower = username.toLowerCase();

    const existingByEmail = await userRepository.findByEmail(email);
    if (existingByEmail) {
      throw createServiceError("Email already registered", 400);
    }

    const existingByUsername = await userRepository.findByUsernameLower(usernameLower);
    if (existingByUsername) {
      throw createServiceError("Username already taken", 400);
    }

    const otp = this.generateOTP();

    // Issue OTP in Redis first so registration fails closed before creating DB rows if Redis is down
    await otpStore.issueOtp({
      purpose: "verify",
      email,
      otp,
      enforceCooldown: false,
    });

    let user;
    try {
      const db = getDrizzleDb();
      user = await db.transaction(async (tx) => {
        const createdUser = await userRepository.create(
          {
            username,
            email,
            password,
            fullName,
            isEmailVerified: false,
          },
          tx
        );

        await streakRepository.createForUser(createdUser.id, {}, tx);
        return createdUser;
      });
    } catch (dbErr) {
      await otpStore.revokeOtp({ purpose: "verify", email }).catch(() => null);
      throw dbErr;
    }

    try {
      await EmailService.sendVerificationOTP(email, otp, fullName);
    } catch (emailError) {
      console.error("[AuthService] Verification email delivery failed during registration:", emailError?.message);
      await otpStore.revokeOtp({ purpose: "verify", email }).catch(() => null);
      await userRepository.delete(user.id).catch(() => null);
      throw createServiceError(
        "Unable to send verification email right now. Please try again later.",
        503
      );
    }

    return {
      message: "Registration successful. Please check your email for verification code.",
    };
  }

  static async resendCode(userData) {
    const { email, fullName } = userData || {};
    if (!email) {
      return { message: "Please check your email for verification code." };
    }

    const user = await userRepository.findByEmail(email);

    // If user does not exist or is already verified, do not alter account state or leak existence
    if (!user || user.isEmailVerified) {
      return { message: "Please check your email for verification code." };
    }

    const otp = this.generateOTP();
    await otpStore.issueOtp({
      purpose: "verify",
      email,
      otp,
      enforceCooldown: true,
    });

    try {
      await EmailService.sendVerificationOTP(email, otp, fullName || user.fullName);
    } catch (emailError) {
      console.error("[AuthService] Verification resend email failed:", emailError?.message);
      await otpStore.revokeOtp({ purpose: "verify", email }).catch(() => null);
      throw createServiceError(
        "Unable to send verification email right now. Please try again later.",
        503
      );
    }

    return { message: "Please check your email for verification code." };
  }

  static async verifyEmail(email, otp) {
    if (!email || !otp) {
      throw createServiceError("Invalid or expired verification code", 400);
    }

    const outcome = await otpStore.verifyAndConsumeOtp({
      purpose: "verify",
      email,
      otp,
    });

    if (outcome === "MAX_ATTEMPTS") {
      throw createServiceError(
        "Too many failed verification attempts. Please request a new code.",
        429
      );
    }

    if (outcome !== "OK") {
      throw createServiceError("Invalid or expired verification code", 400);
    }

    const user = await userRepository.findByEmail(email);
    if (!user) {
      throw createServiceError("Invalid or expired verification code", 400);
    }

    await userRepository.update(user.id, { isEmailVerified: true });

    return { message: "Email verified successfully" };
  }

  static toPublicUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      fullName: user.fullName,
      createdAt: user.createdAt,
      lastLogin: user.lastLogin,
      type: user.type,
      accountType: user.accountType || user.type || "user",
      settings: user.settings,
    };
  }

  static async authenticateCredentials(usernameOrEmail, password) {
    const user = await userRepository.findByEmailOrUsername(usernameOrEmail);

    if (!user || !(await user.comparePassword(password))) {
      throw createServiceError("Invalid credentials", 401);
    }

    if (!user.isActive) {
      throw createServiceError("Account is inactive.", 401);
    }

    if (!user.isEmailVerified) {
      return {
        authenticated: false,
        requiresEmailVerification: true,
        message: "Please verify your email before logging in",
        userData: { fullName: user.fullName, email: user.email },
      };
    }

    const updatedUser = (await userRepository.updateLastLogin(user.id)) || user;
    return {
      authenticated: true,
      user: updatedUser,
    };
  }

  static async requestPasswordReset(email) {
    if (!email || typeof email !== "string" || !email.trim()) {
      return {
        message:
          "If an account exists with this email address, a password reset code has been sent.",
      };
    }

    // Apply cooldown uniformly per email before user lookup to prevent account enumeration
    await otpStore.acquireCooldown({ purpose: "reset", email });

    const user = await userRepository.findByEmail(email);

    if (user && user.isActive) {
      const otp = this.generateOTP();
      await otpStore.issueOtp({
        purpose: "reset",
        email,
        otp,
        cooldownSeconds: 0, // Cooldown already acquired uniformly above
        enforceCooldown: false,
      });

      try {
        await EmailService.sendPasswordResetOTP(email, otp, user.fullName);
      } catch (emailError) {
        console.error("[AuthService] Password reset email failed:", emailError?.message);
        await otpStore.revokeOtp({ purpose: "reset", email }).catch(() => null);
        throw createServiceError(
          "Unable to send password reset email right now. Please try again later.",
          503
        );
      }
    }

    return {
      message:
        "If an account exists with this email address, a password reset code has been sent.",
    };
  }

  static async resetPassword(email, otp, newPassword) {
    if (!email || !otp || !newPassword) {
      throw createServiceError("Invalid or expired reset code", 400);
    }

    const outcome = await otpStore.verifyAndConsumeOtp({
      purpose: "reset",
      email,
      otp,
    });

    if (outcome === "MAX_ATTEMPTS") {
      throw createServiceError(
        "Too many failed reset attempts. Please request a new code.",
        429
      );
    }

    if (outcome !== "OK") {
      throw createServiceError("Invalid or expired reset code", 400);
    }

    const user = await userRepository.findByEmail(email);
    if (!user) {
      throw createServiceError("Invalid or expired reset code", 400);
    }

    const db = getDrizzleDb();
    await db.transaction(async (tx) => {
      await userRepository.update(
        user.id,
        { password: newPassword, incrementAuthVersion: true },
        tx
      );
      await authSessionRepository.markAllRevokedForUser(
        user.id,
        "password_reset",
        {},
        tx
      );
    });

    // Global revocation: PG authVersion already committed as immediate backstop; clean Redis best-effort
    await sessionStore.revokeAllForUser(user.id).catch((err) => {
      console.error("[AuthService] Non-fatal Redis cleanup error during resetPassword:", err?.message);
    });

    return { message: "Password reset successfully" };
  }

  // Get user by ID
  static async getUserById(userId) {
    const user = await userRepository.findById(userId);
    if (!user) {
      throw createServiceError("User not found", 404);
    }
    return user;
  }

  // Change authenticated password (global revocation via SessionAuthService)
  static async changePassword(userId, currentPassword, newPassword) {
    return sessionAuthService.changePassword({
      userId,
      currentPassword,
      newPassword,
    });
  }
}

export default AuthService;
