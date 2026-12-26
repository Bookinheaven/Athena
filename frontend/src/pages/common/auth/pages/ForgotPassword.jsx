import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowLeft, ArrowRight } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import LoadingSpinner from '@/components/LoadingSpinner/LoadingSpinner';
import { PLACEHOLDERS } from '@/constants/placeholders.js';

const ForgotPassword = () => {
  const navigate = useNavigate();
  const { requestPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setError('Please enter your email address');
      return;
    }

    setLoading(true);
    setError('');

    try {
      await requestPasswordReset(trimmed);
      navigate('/reset-password', { state: { email: trimmed } });
    } catch (err) {
      setError(err.message || 'Failed to send reset instructions. Please check the email provided.');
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
          Reset password
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
          Enter your email and we'll send you a 6-digit verification code to recover your account.
        </p>
      </div>

      {error && (
        <motion.div
          role="alert"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="rounded-lg p-3.5 mb-5 flex items-start gap-2.5 border border-destructive/40 bg-destructive/10 text-destructive"
        >
          <AlertCircle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs font-medium leading-relaxed">{error}</p>
        </motion.div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor="email" className="block text-xs font-medium text-foreground mb-1.5 select-none">
            Email Address
          </label>
          <input
            ref={inputRef}
            id="email"
            name="email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError('');
            }}
            autoComplete="email"
            aria-invalid={Boolean(error)}
            className={`w-full px-3.5 py-2.5 rounded-lg border text-sm bg-card text-foreground placeholder:text-muted-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 ${
              error
                ? 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/40 bg-destructive/5'
                : 'border-input focus-visible:border-ring focus-visible:ring-ring/40'
            }`}
            placeholder={PLACEHOLDERS.auth.email}
          />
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
              <span>Send recovery code</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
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

export default ForgotPassword;
