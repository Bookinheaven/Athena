import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import LoadingSpinner from '@/components/LoadingSpinner/LoadingSpinner';

const OTPVerification = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { verifyEmail, resendOTPCode } = useAuth();
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);
  const firstInputRef = useRef(null);
  const timerIntervalRef = useRef(null);
  const isMountedRef = useRef(true);
  const submitInFlightRef = useRef(false);
  const resendInFlightRef = useRef(false);

  const email = location.state?.email;
  const fullName = location.state?.fullName;

  const startResendCooldown = (seconds = 60) => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    setTimer(seconds);
    setCanResend(false);
    timerIntervalRef.current = setInterval(() => {
      setTimer((prevTimer) => {
        if (prevTimer <= 1) {
          clearInterval(timerIntervalRef.current);
          timerIntervalRef.current = null;
          if (isMountedRef.current) setCanResend(true);
          return 0;
        }
        return prevTimer - 1;
      });
    }, 1000);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!email) {
      navigate('/register', { replace: true });
      return;
    }
    firstInputRef.current?.focus();

    if (location.state?.resendError) {
      setError(location.state.resendError);
      setCanResend(true);
      setTimer(0);
      return;
    }

    if (location.state?.resendSent) {
      setStatusMessage('A new verification code has been sent to your email.');
    }

    startResendCooldown(60);
  }, [email, navigate, location.state?.resendError, location.state?.resendSent]);

  const handleChange = (element, index) => {
    const value = element.value;
    if (isNaN(value)) return;

    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    setError('');

    if (value && element.nextSibling) {
      element.nextSibling.focus();
    }
  };

  const handleKeyDown = (e, index) => {
    if (e.key === 'Backspace' && !otp[index] && e.target.previousSibling) {
      e.target.previousSibling.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData('text').slice(0, 6).split('');
    if (pastedData.some(isNaN)) return;

    const newOtp = [...otp];
    pastedData.forEach((value, index) => {
      if (index < 6) newOtp[index] = value;
    });
    setOtp(newOtp);

    const nextFocusIndex = Math.min(pastedData.length, 5);
    const inputs = e.target.parentElement.querySelectorAll('input');
    if (inputs[nextFocusIndex]) {
      inputs[nextFocusIndex].focus();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitInFlightRef.current || loading) return;

    const otpString = otp.join('');
    if (otpString.length !== 6) {
      setError('Please enter the complete 6-digit verification code');
      return;
    }

    submitInFlightRef.current = true;
    setLoading(true);
    setError('');
    try {
      await verifyEmail(email, otpString);
      if (!isMountedRef.current) return;
      navigate('/login', {
        replace: true,
        state: {
          email,
          message: 'Email verified successfully! Please sign in to continue.',
        },
      });
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(err.message || 'Verification failed. Please try again.');
    } finally {
      submitInFlightRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleResend = async () => {
    if (!canResend || resendInFlightRef.current || resendLoading) return;

    resendInFlightRef.current = true;
    setResendLoading(true);
    setError('');
    setStatusMessage('');
    try {
      await resendOTPCode({ email, fullName });
      if (!isMountedRef.current) return;
      setStatusMessage('A new verification code has been sent to your email.');
      startResendCooldown(60);
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(err.message || 'Failed to resend code. Please try again.');
    } finally {
      resendInFlightRef.current = false;
      if (isMountedRef.current) {
        setResendLoading(false);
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
          Verify email address
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
          Enter the 6-digit verification code sent to{' '}
          <span className="font-medium text-foreground break-all">{email}</span>
        </p>
      </div>

      {statusMessage && !error && (
        <motion.div
          role="status"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="rounded-lg p-3.5 mb-5 flex items-start gap-2.5 border border-success/40 bg-success/10 text-foreground"
        >
          <CheckCircle2 className="size-4 shrink-0 mt-0.5 text-success" aria-hidden="true" />
          <p className="text-xs font-medium leading-relaxed">{statusMessage}</p>
        </motion.div>
      )}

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

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <div>
          <label className="block text-xs font-mono font-medium uppercase tracking-wider text-muted-foreground mb-3 select-none">
            Verification Code
          </label>
          <div className="flex justify-between gap-2" onPaste={handlePaste}>
            {otp.map((data, index) => (
              <input
                key={index}
                ref={index === 0 ? firstInputRef : null}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={data}
                aria-label={`Verification digit ${index + 1}`}
                aria-invalid={Boolean(error)}
                onChange={(e) => handleChange(e.target, index)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className={`w-11 h-12 sm:w-12 sm:h-14 text-center text-lg font-mono font-bold rounded-lg border bg-card text-foreground shadow-xs motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                  error
                    ? 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/40 bg-destructive/5'
                    : 'border-input focus-visible:border-ring focus-visible:ring-ring/40'
                }`}
              />
            ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-medium text-sm motion-safe:transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer motion-safe:active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:cursor-not-allowed select-none"
        >
          {loading ? (
            <LoadingSpinner size="small" text="" />
          ) : (
            <>
              <span>Verify & continue</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </>
          )}
        </button>
      </form>

      <div className="mt-7 pt-5 border-t border-border text-center select-none">
        <p className="text-xs text-muted-foreground">
          Didn't receive a code?{' '}
          <button
            type="button"
            onClick={handleResend}
            disabled={!canResend || resendLoading}
            className="font-medium text-foreground hover:underline disabled:opacity-50 disabled:cursor-not-allowed motion-safe:transition-colors inline-flex items-center gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            {resendLoading ? (
              'Resending...'
            ) : canResend ? (
              'Resend now'
            ) : (
              `Resend in ${timer}s`
            )}
          </button>
        </p>
      </div>
    </motion.div>
  );
};

export default OTPVerification;
