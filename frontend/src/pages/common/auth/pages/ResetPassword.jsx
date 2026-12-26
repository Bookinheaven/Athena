import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { validatePassword } from '@/utils/validation';
import LoadingSpinner from '@/components/LoadingSpinner/LoadingSpinner';
import { PLACEHOLDERS } from '@/constants/placeholders.js';

const inputClass = (hasError) =>
  `w-full px-3.5 py-2.5 rounded-lg border text-sm bg-card text-foreground placeholder:text-muted-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 ${
    hasError
      ? 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/40 bg-destructive/5'
      : 'border-input focus-visible:border-ring focus-visible:ring-ring/40'
  }`;

const ResetPassword = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { resetPassword } = useAuth();
  const [formData, setFormData] = useState({
    otp: ['', '', '', '', '', ''],
    newPassword: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const firstInputRef = useRef(null);

  const email = location.state?.email;

  useEffect(() => {
    if (!email) {
      navigate('/forgot-password', { replace: true });
      return;
    }
    firstInputRef.current?.focus();
  }, [email, navigate]);

  const handleOtpChange = (element, index) => {
    const value = element.value;
    if (isNaN(value)) return;

    const newOtp = [...formData.otp];
    newOtp[index] = value;
    setFormData((prev) => ({ ...prev, otp: newOtp }));
    if (errors.otp) {
      setErrors((prev) => ({ ...prev, otp: '' }));
    }

    if (value && element.nextSibling) {
      element.nextSibling.focus();
    }
  };

  const handleOtpKeyDown = (e, index) => {
    if (e.key === 'Backspace' && !formData.otp[index] && e.target.previousSibling) {
      e.target.previousSibling.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData('text').slice(0, 6).split('');
    if (pastedData.some(isNaN)) return;

    const newOtp = [...formData.otp];
    pastedData.forEach((value, index) => {
      if (index < 6) newOtp[index] = value;
    });
    setFormData((prev) => ({ ...prev, otp: newOtp }));
    if (errors.otp) setErrors((prev) => ({ ...prev, otp: '' }));

    const nextFocusIndex = Math.min(pastedData.length, 5);
    const inputs = e.target.parentElement.querySelectorAll('input');
    if (inputs[nextFocusIndex]) {
      inputs[nextFocusIndex].focus();
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    if (errors[name]) {
      setErrors((prev) => ({
        ...prev,
        [name]: '',
      }));
    }
  };

  const validateForm = () => {
    const newErrors = {};

    const otpString = formData.otp.join('');
    if (otpString.length !== 6) {
      newErrors.otp = 'Please enter the complete 6-digit verification code';
    }

    const passwordError = validatePassword(formData.newPassword);
    if (passwordError) newErrors.newPassword = passwordError;

    if (formData.newPassword !== formData.confirmPassword) {
      newErrors.confirmPassword = 'Passwords do not match';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!validateForm()) return;

    setLoading(true);
    try {
      const otpString = formData.otp.join('');
      await resetPassword(email, otpString, formData.newPassword);
      navigate('/login', {
        replace: true,
        state: {
          message: 'Password reset successfully! Please sign in with your new password.',
        },
      });
    } catch (error) {
      setErrors({ submit: error.message || 'Failed to reset password. Please verify the code and try again.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="w-full"
    >
      <div className="mb-7 select-none">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">
          Create new password
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
          Enter the code sent to{' '}
          <span className="font-medium text-foreground break-all">{email}</span> and set your new password.
        </p>
      </div>

      {errors.submit && (
        <motion.div
          role="alert"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="rounded-lg p-3.5 mb-5 flex items-start gap-2.5 border border-destructive/40 bg-destructive/10 text-destructive"
        >
          <AlertCircle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs font-medium leading-relaxed">{errors.submit}</p>
        </motion.div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        <div>
          <label className="block text-xs font-mono font-medium uppercase tracking-wider text-muted-foreground mb-3 select-none">
            Verification Code
          </label>
          <div className="flex justify-between gap-2" onPaste={handlePaste}>
            {formData.otp.map((digit, index) => (
              <input
                key={index}
                ref={index === 0 ? firstInputRef : null}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={digit}
                aria-label={`Verification digit ${index + 1}`}
                aria-invalid={Boolean(errors.otp)}
                onChange={(e) => handleOtpChange(e.target, index)}
                onKeyDown={(e) => handleOtpKeyDown(e, index)}
                className={`w-11 h-12 sm:w-12 sm:h-14 text-center text-lg font-mono font-bold rounded-lg border bg-card text-foreground shadow-xs motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                  errors.otp
                    ? 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/40 bg-destructive/5'
                    : 'border-input focus-visible:border-ring focus-visible:ring-ring/40'
                }`}
              />
            ))}
          </div>
          {errors.otp && (
            <p role="alert" className="text-xs text-destructive font-medium mt-1.5">
              {errors.otp}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="newPassword" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            New Password
          </label>
          <div className="relative">
            <input
              id="newPassword"
              name="newPassword"
              autoComplete="new-password"
              type={showPassword ? 'text' : 'password'}
              value={formData.newPassword}
              onChange={handleChange}
              aria-invalid={Boolean(errors.newPassword)}
              className={`${inputClass(Boolean(errors.newPassword))} pr-10`}
              placeholder={PLACEHOLDERS.auth.passwordRequirements}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 px-3 flex items-center rounded-r-lg text-muted-foreground hover:text-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
          {errors.newPassword && (
            <p role="alert" className="mt-1.5 text-xs text-destructive font-medium">
              {errors.newPassword}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="confirmPassword" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Confirm New Password
          </label>
          <div className="relative">
            <input
              id="confirmPassword"
              name="confirmPassword"
              autoComplete="new-password"
              type={showConfirmPassword ? 'text' : 'password'}
              value={formData.confirmPassword}
              onChange={handleChange}
              aria-invalid={Boolean(errors.confirmPassword)}
              className={`${inputClass(Boolean(errors.confirmPassword))} pr-10`}
              placeholder={PLACEHOLDERS.auth.confirmNewPassword}
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showConfirmPassword}
              className="absolute inset-y-0 right-0 px-3 flex items-center rounded-r-lg text-muted-foreground hover:text-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              {showConfirmPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
          {errors.confirmPassword && (
            <p role="alert" className="mt-1.5 text-xs text-destructive font-medium">
              {errors.confirmPassword}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full mt-2 py-2.5 px-4 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-medium text-sm motion-safe:transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer motion-safe:active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:cursor-not-allowed select-none"
        >
          {loading ? (
            <LoadingSpinner size="small" text="" />
          ) : (
            <>
              <span>Reset password</span>
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
            </>
          )}
        </button>
      </form>

      <div className="mt-7 pt-5 border-t border-border text-center select-none">
        <Link
          to="/login"
          className="text-xs font-medium text-muted-foreground hover:text-foreground motion-safe:transition-colors inline-flex items-center gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Return to sign in</span>
        </Link>
      </div>
    </motion.div>
  );
};

export default ResetPassword;
