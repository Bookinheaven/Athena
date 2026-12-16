import AuthService from '../services/authService.js';
import { validationResult } from 'express-validator';
import { sendSafeError } from '../utils/httpError.js';

class AuthController {
  // Register
  static async register(req, res) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: 'Validation failed',
          errors: errors.array()
        });
      }

      const result = await AuthService.registerUser(req.body);
      res.status(201).json({
        success: true,
        ...result
      });
    } catch (error) {
      sendSafeError(res, error, {
        defaultStatus: 400,
        context: 'AuthController',
        fallbackMessage: 'Authentication request failed.'
      });
    }
  }
  static async otpResend(req, res) {
    try {
      const result = await AuthService.resendCode(req.body)
      res.status(201).json({
        success: true,
        ...result
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: 'AuthController.otpResend',
        fallbackMessage: 'Failed to resend verification code.'
      });
    }
  }
  // Verify email
  static async verifyEmail(req, res) {
    try {
      const { email, otp } = req.body;
      const result = await AuthService.verifyEmail(email, otp);
      res.json({
        success: true,
        ...result
      });
    } catch (error) {
      sendSafeError(res, error, {
        defaultStatus: 400,
        context: 'AuthController',
        fallbackMessage: 'Authentication request failed.'
      });
    }
  }

  // Request password reset
  static async requestPasswordReset(req, res) {
    try {
      const { email } = req.body;
      const result = await AuthService.requestPasswordReset(email);
      res.json({
        success: true,
        ...result
      });
    } catch (error) {
      sendSafeError(res, error, {
        defaultStatus: 400,
        context: 'AuthController',
        fallbackMessage: 'Authentication request failed.'
      });
    }
  }

  // Reset password
  static async resetPassword(req, res) {
    try {
      const { email, otp, newPassword } = req.body;
      const result = await AuthService.resetPassword(email, otp, newPassword);
      res.json({
        success: true,
        ...result
      });
    } catch (error) {
      sendSafeError(res, error, {
        defaultStatus: 400,
        context: 'AuthController',
        fallbackMessage: 'Authentication request failed.'
      });
    }
  }
}

export default AuthController;
