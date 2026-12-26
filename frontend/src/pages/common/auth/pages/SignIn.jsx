import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { useMultiAccount } from '@contexts/MultiAccountContext';
import LoadingSpinner from '@/components/LoadingSpinner/LoadingSpinner';
import AccountSwitcherModal from '@/components/AccountSwitcherModal';
import { PLACEHOLDERS } from '@/constants/placeholders.js';
import { resolveSafeRedirectPath } from '@/utils/authRedirect';

const SESSION_EXPIRED_MESSAGE = 'Your session expired — please sign in again.';

const inputClass = (hasError) =>
  `w-full px-3.5 py-2.5 rounded-lg border text-sm bg-card text-foreground placeholder:text-muted-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 ${
    hasError
      ? 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/40 bg-destructive/5'
      : 'border-input focus-visible:border-ring focus-visible:ring-ring/40'
  }`;

const Login = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, resendOTPCode, sessionExpiredNotice, clearSessionExpiredNotice } = useAuth();
  const { savedAccounts, refreshAccounts } = useMultiAccount();
  const [showSwitcherModal, setShowSwitcherModal] = useState(false);
  const [formData, setFormData] = useState({
    usernameOrEmail: '',
    password: '',
    rememberMe: false,
  });
  const [errors, setErrors] = useState({});
  const [statusMessage, setStatusMessage] = useState('');
  const [statusTone, setStatusTone] = useState('info'); // 'info' | 'warning'
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const inputRef = useRef(null);
  const passwordRef = useRef(null);
  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (sessionExpiredNotice) {
      setStatusMessage(SESSION_EXPIRED_MESSAGE);
      setStatusTone('warning');
      clearSessionExpiredNotice?.();
    } else if (location.state?.message) {
      setStatusMessage(location.state.message);
      setStatusTone('info');
    }
    const prefilled = location.state?.prefillEmail || location.state?.email;
    if (prefilled) {
      setFormData((prev) => ({
        ...prev,
        usernameOrEmail: String(prefilled).trim(),
      }));
      passwordRef.current?.focus();
    } else {
      inputRef.current?.focus();
    }
  }, [location.state, sessionExpiredNotice, clearSessionExpiredNotice]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    if (type === 'checkbox') {
      setFormData((prev) => ({
        ...prev,
        [name]: checked,
      }));
      return;
    }
    // Never discard pasted values with whitespace or mutate password characters.
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    if (errors[name] || errors.submit) {
      setErrors((prev) => ({
        ...prev,
        [name]: '',
        submit: '',
      }));
    }
  };

  const handleIdentifierBlur = () => {
    setFormData((prev) => {
      const trimmed = prev.usernameOrEmail.trim();
      if (trimmed === prev.usernameOrEmail) return prev;
      return { ...prev, usernameOrEmail: trimmed };
    });
  };

  const validateForm = () => {
    const newErrors = {};
    const trimmedIdentifier = formData.usernameOrEmail.trim();

    if (!trimmedIdentifier) {
      newErrors.usernameOrEmail = 'Username or email is required';
    }

    if (!formData.password) {
      newErrors.password = 'Password is required';
    }

    setErrors(newErrors);
    return { valid: Object.keys(newErrors).length === 0, trimmedIdentifier };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current || loading) return;

    const { valid, trimmedIdentifier } = validateForm();
    if (!valid) return;

    submittingRef.current = true;
    setLoading(true);
    setStatusMessage('');
    setErrors({});

    // Normalize identifier by trimming; never trim or modify the password.
    const payload = {
      ...formData,
      usernameOrEmail: trimmedIdentifier,
    };
    if (trimmedIdentifier !== formData.usernameOrEmail) {
      setFormData((prev) => ({ ...prev, usernameOrEmail: trimmedIdentifier }));
    }

    try {
      const res = await login(payload);
      if (!isMountedRef.current) return;

      if (res?.message === 'Please verify your email before logging in') {
        let resendSent = false;
        let resendError = '';
        try {
          await resendOTPCode({ email: res.userData.email, fullName: res.userData.fullName });
          resendSent = true;
        } catch (resendErr) {
          resendError =
            resendErr?.message ||
            'We could not send a new verification code automatically. Please click Resend now.';
        }
        if (!isMountedRef.current) return;
        navigate('/verify-email', {
          state: {
            email: res.userData.email,
            fullName: res.userData.fullName,
            resendSent,
            resendError,
          },
        });
        return;
      }

      await refreshAccounts?.();
      if (!isMountedRef.current) return;
      const destination = resolveSafeRedirectPath(location.state?.from, '/dashboard');
      navigate(destination, { replace: true });
    } catch (error) {
      if (!isMountedRef.current) return;
      setErrors({ submit: error.message || 'Failed to sign in. Please check your credentials.' });
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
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
          Sign in to your workspace
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
          Enter your credentials to access your focus sessions and schedule.
        </p>
      </div>

      {statusMessage && !errors.submit && (
        <motion.div
          role="status"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className={`rounded-lg p-3.5 mb-5 flex items-start gap-2.5 border ${
            statusTone === 'warning'
              ? 'border-warning/40 bg-warning/10 text-foreground'
              : 'border-success/40 bg-success/10 text-foreground'
          }`}
        >
          {statusTone === 'warning' ? (
            <AlertTriangle className="size-4 shrink-0 mt-0.5 text-warning" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-4 shrink-0 mt-0.5 text-success" aria-hidden="true" />
          )}
          <p className="text-xs font-medium leading-relaxed">{statusMessage}</p>
        </motion.div>
      )}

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

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor="usernameOrEmail" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Username or Email
          </label>
          <input
            ref={inputRef}
            id="usernameOrEmail"
            name="usernameOrEmail"
            type="text"
            value={formData.usernameOrEmail}
            onChange={handleChange}
            onBlur={handleIdentifierBlur}
            autoComplete="username"
            aria-invalid={Boolean(errors.usernameOrEmail)}
            aria-describedby={errors.usernameOrEmail ? 'usernameOrEmail-error' : undefined}
            className={inputClass(Boolean(errors.usernameOrEmail))}
            placeholder={PLACEHOLDERS.auth.email}
          />
          {errors.usernameOrEmail && (
            <p id="usernameOrEmail-error" role="alert" className="mt-1.5 text-xs text-destructive font-medium">
              {errors.usernameOrEmail}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="password" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              ref={passwordRef}
              name="password"
              autoComplete="current-password"
              type={showPassword ? 'text' : 'password'}
              value={formData.password}
              onChange={handleChange}
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? 'password-error' : undefined}
              className={`${inputClass(Boolean(errors.password))} pr-10`}
              placeholder={PLACEHOLDERS.auth.password}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-1 right-1 px-2 flex items-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/60 motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 cursor-pointer"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
          {errors.password && (
            <p id="password-error" role="alert" className="mt-1.5 text-xs text-destructive font-medium">
              {errors.password}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5 select-none">
          <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground motion-safe:transition-colors">
            <input
              type="checkbox"
              name="rememberMe"
              checked={formData.rememberMe}
              onChange={handleChange}
              className="size-3.5 rounded border-input accent-primary bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 cursor-pointer"
            />
            <span>Keep me signed in (up to 30 days)</span>
          </label>
          <Link
            to="/forgot-password"
            className="text-xs text-muted-foreground hover:text-foreground motion-safe:transition-colors rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 shrink-0"
          >
            Forgot password?
          </Link>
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
              <span>Sign in</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </>
          )}
        </button>
      </form>

      <div className="mt-7 pt-5 border-t border-border text-center select-none space-y-2">
        <p className="text-xs text-muted-foreground">
          Don't have a workspace?{' '}
          <Link
            to="/register"
            className="font-medium text-foreground hover:underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Create account
          </Link>
        </p>

        {savedAccounts && savedAccounts.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Or{' '}
            <button
              type="button"
              onClick={() => setShowSwitcherModal(true)}
              className="font-medium text-foreground hover:underline cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              switch to an existing account ({savedAccounts.length})
            </button>
          </p>
        )}
      </div>

      <AccountSwitcherModal
        isOpen={showSwitcherModal}
        onClose={() => setShowSwitcherModal(false)}
      />
    </motion.div>
  );
};

export default Login;
