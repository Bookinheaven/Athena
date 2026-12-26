import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import {
  validateEmail,
  validatePassword,
  validateUsername,
  validateFullName,
} from '@/utils/validation';
import LoadingSpinner from '@/components/LoadingSpinner/LoadingSpinner';
import { APP_CONFIG } from '@/config/branding';
import { PLACEHOLDERS } from '@/constants/placeholders.js';

const inputClass = (hasError) =>
  `w-full px-3.5 py-2.5 rounded-lg border text-sm bg-card text-foreground placeholder:text-muted-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 ${
    hasError
      ? 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/40 bg-destructive/5'
      : 'border-input focus-visible:border-ring focus-visible:ring-ring/40'
  }`;

const Register = () => {
  const navigate = useNavigate();
  const { register } = useAuth();
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
    fullName: '',
  });
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const getPasswordStrength = (pwd) => {
    if (!pwd) return { score: 0, label: '', color: 'bg-muted' };
    let score = 0;
    if (pwd.length >= 8) score++;
    if (pwd.length >= 12) score++;
    if (/[A-Z]/.test(pwd)) score++;
    if (/[0-9]/.test(pwd)) score++;
    if (/[^A-Za-z0-9]/.test(pwd)) score++;

    if (score <= 2) return { score, label: 'Weak', color: 'bg-destructive' };
    if (score <= 4) return { score, label: 'Medium', color: 'bg-warning' };
    return { score, label: 'Strong', color: 'bg-success' };
  };

  const pwdStrength = getPasswordStrength(formData.password);

  const handleChange = (e) => {
    const { name, value } = e.target;
    let newValue = value;
    if (name === 'fullName') {
      newValue = newValue.replace(/\s+/g, ' ').trimStart();
    } else if (name === 'email') {
      newValue = newValue.toLowerCase();
    } else if (name === 'username') {
      if (/\s/.test(newValue)) return;
    }
    setFormData((prev) => ({
      ...prev,
      [name]: newValue,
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
    const usernameError = validateUsername(formData.username);
    if (usernameError) newErrors.username = usernameError;
    if (!validateEmail(formData.email)) {
      newErrors.email = 'Please enter a valid email address';
    }
    const passwordError = validatePassword(formData.password);
    if (passwordError) newErrors.password = passwordError;
    if (formData.password !== formData.confirmPassword) {
      newErrors.confirmPassword = 'Passwords do not match';
    }
    const fullNameError = validateFullName(formData.fullName);
    if (fullNameError) newErrors.fullName = fullNameError;
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!validateForm()) return;

    setLoading(true);
    try {
      await register(formData);
      navigate('/verify-email', {
        state: { email: formData.email, fullName: formData.fullName },
      });
    } catch (error) {
      setErrors({ submit: error.message || 'Failed to register account.' });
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
      <div className="mb-6 select-none">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">
          Create workspace account
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
          Join {APP_CONFIG.shortName} and start building structured focus habits.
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

      <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
        <div>
          <label htmlFor="fullName" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Full Name
          </label>
          <input
            ref={inputRef}
            id="fullName"
            name="fullName"
            type="text"
            autoComplete="name"
            value={formData.fullName}
            onChange={handleChange}
            aria-invalid={Boolean(errors.fullName)}
            className={inputClass(Boolean(errors.fullName))}
            placeholder={PLACEHOLDERS.auth.fullName}
          />
          {errors.fullName && (
            <p role="alert" className="mt-1 text-xs text-destructive font-medium">
              {errors.fullName}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="username" className="block text-xs font-medium text-foreground mb-1.5 select-none">
              Username
            </label>
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              value={formData.username}
              onChange={handleChange}
              aria-invalid={Boolean(errors.username)}
              className={inputClass(Boolean(errors.username))}
              placeholder={PLACEHOLDERS.auth.username}
            />
            {errors.username && (
              <p role="alert" className="mt-1 text-xs text-destructive font-medium">
                {errors.username}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="email" className="block text-xs font-medium text-foreground mb-1.5 select-none">
              Email Address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              value={formData.email}
              onChange={handleChange}
              autoComplete="email"
              aria-invalid={Boolean(errors.email)}
              className={inputClass(Boolean(errors.email))}
              placeholder={PLACEHOLDERS.auth.email}
            />
            {errors.email && (
              <p role="alert" className="mt-1 text-xs text-destructive font-medium">
                {errors.email}
              </p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="password" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              autoComplete="new-password"
              type={showPassword ? 'text' : 'password'}
              value={formData.password}
              onChange={handleChange}
              aria-invalid={Boolean(errors.password)}
              className={`${inputClass(Boolean(errors.password))} pr-10`}
              placeholder={PLACEHOLDERS.auth.passwordRequirements}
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
          {formData.password && (
            <div className="mt-2 flex items-center gap-2 select-none">
              <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden flex gap-1">
                <div className={`h-full flex-1 motion-safe:transition-colors duration-300 ${pwdStrength.score >= 1 ? pwdStrength.color : 'bg-transparent'}`} />
                <div className={`h-full flex-1 motion-safe:transition-colors duration-300 ${pwdStrength.score >= 3 ? pwdStrength.color : 'bg-transparent'}`} />
                <div className={`h-full flex-1 motion-safe:transition-colors duration-300 ${pwdStrength.score >= 5 ? pwdStrength.color : 'bg-transparent'}`} />
              </div>
              <span className="text-[10px] font-mono font-medium uppercase tracking-wider text-muted-foreground">
                {pwdStrength.label}
              </span>
            </div>
          )}
          {errors.password && (
            <p role="alert" className="mt-1 text-xs text-destructive font-medium">
              {errors.password}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="confirmPassword" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Confirm Password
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
              placeholder={PLACEHOLDERS.auth.confirmPassword}
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              className="absolute inset-y-1 right-1 px-2 flex items-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/60 motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 cursor-pointer"
              aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showConfirmPassword}
            >
              {showConfirmPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
          {errors.confirmPassword && (
            <p role="alert" className="mt-1 text-xs text-destructive font-medium">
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
              <span>Create account</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </>
          )}
        </button>
      </form>

      <div className="mt-6 pt-5 border-t border-border text-center select-none">
        <p className="text-xs text-muted-foreground">
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-medium text-foreground hover:underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Sign in
          </Link>
        </p>
      </div>
    </motion.div>
  );
};

export default Register;
