import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '../components/Button';

export function maskEmail(email: string): string {
  if (!email || typeof email !== 'string' || !email.includes('@')) {
    return email || '';
  }
  const [local, domain] = email.split('@');
  if (!domain) return email;

  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  const visibleChars = Math.min(2, local.length);
  const starsCount = Math.max(3, local.length - visibleChars);
  return `${local.slice(0, visibleChars)}${'*'.repeat(starsCount)}@${domain}`;
}

export const VerifyEmail: React.FC = () => {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { checkAuth } = useAuth();

  const rawEmailParam = searchParams.get('email') || (location.state as any)?.email || '';
  const normalizedEmail = rawEmailParam.trim().toLowerCase();

  const [otp, setOtp] = useState<string[]>(['', '', '', '', '', '']);
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [isResending, setIsResending] = useState<boolean>(false);
  const [maxAttemptsExceeded, setMaxAttemptsExceeded] = useState<boolean>(false);

  // Initial countdown: check if initial retryAfterSeconds passed via state
  const initialRetryAfter = typeof (location.state as any)?.retryAfterSeconds === 'number'
    ? (location.state as any).retryAfterSeconds
    : 60;
  const [countdown, setCountdown] = useState<number>(initialRetryAfter > 0 ? initialRetryAfter : 60);

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Timer countdown
  useEffect(() => {
    if (countdown <= 0) return;
    const interval = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [countdown]);

  // Auto focus first input on mount
  useEffect(() => {
    if (normalizedEmail) {
      inputRefs.current[0]?.focus();
    }
  }, [normalizedEmail]);

  const handleInputChange = (index: number, value: string) => {
    // Only accept numeric digit
    const cleaned = value.replace(/\D/g, '');
    if (!cleaned) {
      const newOtp = [...otp];
      newOtp[index] = '';
      setOtp(newOtp);
      return;
    }

    const digit = cleaned.slice(-1);
    const newOtp = [...otp];
    newOtp[index] = digit;
    setOtp(newOtp);
    setError('');

    // Focus next box
    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (!otp[index] && index > 0) {
        e.preventDefault();
        const newOtp = [...otp];
        newOtp[index - 1] = '';
        setOtp(newOtp);
        inputRefs.current[index - 1]?.focus();
      } else if (otp[index]) {
        const newOtp = [...otp];
        newOtp[index] = '';
        setOtp(newOtp);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedText = e.clipboardData.getData('text');
    const digits = pastedText.replace(/\D/g, '').slice(0, 6);
    if (!digits) return;

    const newOtp = [...otp];
    for (let i = 0; i < 6; i++) {
      newOtp[i] = digits[i] || '';
    }
    setOtp(newOtp);
    setError('');

    const focusIndex = Math.min(digits.length, 5);
    inputRefs.current[focusIndex]?.focus();
  };

  const handleVerify = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const fullOtp = otp.join('');
    if (fullOtp.length !== 6 || isVerifying || maxAttemptsExceeded) {
      return;
    }

    setIsVerifying(true);
    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/auth/verify-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: normalizedEmail,
          otp: fullOtp
        })
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        // Verification succeeded
        await checkAuth();
        const targetRoute = data.user?.role === 'super_admin' ? '/super-admin' : '/dashboard';
        navigate(targetRoute, { replace: true });
      } else {
        // Handle error responses cleanly
        if (data.code === 'INVALID_OTP') {
          if (typeof data.attemptsRemaining === 'number') {
            setError(
              data.attemptsRemaining > 0
                ? `Invalid code. ${data.attemptsRemaining} attempt${data.attemptsRemaining === 1 ? '' : 's'} remaining.`
                : 'TOO MANY INCORRECT ATTEMPTS. Please request a new verification code.'
            );
            if (data.attemptsRemaining <= 0) {
              setMaxAttemptsExceeded(true);
            }
          } else {
            setError('INVALID VERIFICATION CODE');
          }
          setOtp(['', '', '', '', '', '']);
          inputRefs.current[0]?.focus();
        } else if (data.code === 'OTP_EXPIRED') {
          setError('THIS CODE HAS EXPIRED. Please request a new verification code.');
        } else if (data.code === 'MAX_ATTEMPTS_EXCEEDED') {
          setError('TOO MANY INCORRECT ATTEMPTS. Please request a new verification code.');
          setOtp(['', '', '', '', '', '']);
          setMaxAttemptsExceeded(true);
        } else if (data.code === 'EMAIL_ALREADY_VERIFIED') {
          setError('Email is already verified. Redirecting to login...');
          setTimeout(() => {
            navigate('/login');
          }, 1500);
        } else {
          setError(data.message || data.error || 'SOMETHING WENT WRONG. Please try again.');
        }
      }
    } catch (err) {
      setError('SOMETHING WENT WRONG. Please check your connection and try again.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    if (countdown > 0 || isResending) return;

    setIsResending(true);
    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/auth/resend-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: normalizedEmail })
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        setCountdown(60);
        setOtp(['', '', '', '', '', '']);
        setMaxAttemptsExceeded(false);
        setSuccess('NEW VERIFICATION CODE SENT');
        inputRefs.current[0]?.focus();
      } else if (response.status === 429 && data.code === 'RESEND_COOLDOWN_ACTIVE') {
        const serverSeconds = typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : 60;
        setCountdown(serverSeconds);
        setError(`Please wait ${serverSeconds} seconds before requesting another code.`);
      } else if (response.status === 503 || data.code === 'VERIFICATION_EMAIL_SEND_FAILED') {
        setError('WE COULD NOT SEND THE EMAIL. Please try again in a few moments.');
      } else if (data.code === 'EMAIL_ALREADY_VERIFIED') {
        setError('Email is already verified. Please login.');
        setTimeout(() => {
          navigate('/login');
        }, 1500);
      } else {
        setError(data.message || data.error || 'SOMETHING WENT WRONG. Please try again.');
      }
    } catch (err) {
      setError('SOMETHING WENT WRONG. Please check your connection and try again.');
    } finally {
      setIsResending(false);
    }
  };

  // Missing or invalid email query parameter
  if (!normalizedEmail || !/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
    return (
      <div className="min-h-screen w-full bg-paper flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md border border-hairline bg-paper p-8 lg:p-12 shadow-sm text-center animate-in fade-in duration-300">
          <div className="mb-6">
            <h1 className="font-display font-bold text-3xl tracking-tight leading-none text-forest">
              GYM MANAGEMENT
              <span className="block text-sm font-mono mt-2 opacity-70 tracking-widest">
                VERIFICATION SESSION NOT FOUND
              </span>
            </h1>
          </div>
          <p className="font-body text-xs text-grid mb-8">
            No valid email address was provided for verification. Please register or login to continue.
          </p>
          <div className="flex flex-col gap-3">
            <Link to="/login" className="w-full">
              <Button variant="primary" className="w-full">
                BACK TO LOGIN
              </Button>
            </Link>
            <Link to="/register" className="w-full">
              <Button variant="outline" className="w-full">
                CREATE ACCOUNT
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const maskedEmail = maskEmail(normalizedEmail);
  const isCodeComplete = otp.join('').length === 6;

  return (
    <div className="min-h-screen w-full bg-paper flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md border border-hairline bg-paper p-6 sm:p-8 lg:p-12 shadow-sm animate-in fade-in duration-300">
        {/* Header with platform-neutral branding */}
        <div className="text-center mb-8">
          <h1 className="font-display font-bold text-3xl sm:text-4xl tracking-tight leading-none text-forest">
            GYM MANAGEMENT
            <span className="block text-sm font-mono mt-2 opacity-70 tracking-widest">
              VERIFY YOUR EMAIL
            </span>
          </h1>
          <p className="font-body text-xs sm:text-sm text-grid mt-4">
            We sent a 6-digit verification code to:
          </p>
          <p className="font-mono text-xs sm:text-sm font-semibold text-forest mt-1 tracking-wider break-all">
            {maskedEmail}
          </p>
        </div>

        {/* Feedback Messages */}
        {error && (
          <div
            className="mb-6 p-3.5 border border-coral text-coral bg-coral/5 font-mono text-xs uppercase tracking-widest text-center"
            role="alert"
          >
            {error}
          </div>
        )}
        {success && (
          <div
            className="mb-6 p-3.5 border border-forest text-forest bg-forest/5 font-mono text-xs uppercase tracking-widest text-center"
            role="status"
          >
            {success}
          </div>
        )}

        <form onSubmit={handleVerify} className="space-y-6">
          {/* 6 Individual Digit Inputs */}
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-widest text-grid text-center mb-3">
              Enter 6-Digit Code
            </label>
            <div className="flex justify-between items-center gap-1.5 sm:gap-2.5 max-w-sm mx-auto">
              {otp.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => (inputRefs.current[idx] = el)}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={1}
                  autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                  value={digit}
                  onChange={(e) => handleInputChange(idx, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(idx, e)}
                  onPaste={handlePaste}
                  aria-label={`Digit ${idx + 1}`}
                  aria-invalid={!!error}
                  disabled={isVerifying}
                  className="w-10 sm:w-12 h-12 sm:h-14 border border-hairline bg-transparent font-mono text-xl sm:text-2xl font-bold text-center text-forest focus:outline-none focus:border-forest transition-colors selection:bg-transparent"
                />
              ))}
            </div>
          </div>

          {/* Verify Button */}
          <Button
            type="submit"
            className="w-full mt-4"
            disabled={!isCodeComplete || isVerifying || maxAttemptsExceeded}
          >
            {isVerifying ? 'VERIFYING...' : 'VERIFY EMAIL'}
          </Button>

          {/* Supporting expiration notice */}
          <p className="text-center font-mono text-[10px] text-grid/80 uppercase tracking-widest">
            The code expires in 10 minutes.
          </p>

          {/* Resend Flow */}
          <div className="pt-4 border-t border-hairline text-center space-y-3">
            <p className="font-mono text-[10px] uppercase tracking-widest text-grid">
              Didn't receive the code?
            </p>
            <button
              type="button"
              onClick={handleResend}
              disabled={countdown > 0 || isResending}
              className={`font-mono text-xs uppercase tracking-widest font-semibold transition-colors ${
                countdown > 0 || isResending
                  ? 'text-grid/50 cursor-not-allowed'
                  : 'text-forest hover:underline cursor-pointer'
              }`}
            >
              {isResending
                ? 'SENDING...'
                : countdown > 0
                ? `RESEND CODE IN ${countdown}s`
                : 'RESEND CODE'}
            </button>
          </div>

          {/* Back to Login */}
          <div className="pt-2 text-center">
            <Link
              to="/login"
              className="font-mono text-[10px] uppercase tracking-widest text-forest/70 hover:text-forest transition-colors underline"
            >
              BACK TO LOGIN
            </Link>
          </div>
        </form>

        {/* Footer links matching other auth pages */}
        <div className="mt-8 pt-6 border-t border-hairline flex flex-wrap items-center justify-center gap-3 text-[10px] font-mono text-grid/70">
          <Link to="/privacy-policy" className="hover:text-forest hover:underline transition-colors">
            Privacy Policy
          </Link>
          <span>•</span>
          <Link to="/terms" className="hover:text-forest hover:underline transition-colors">
            Terms of Service
          </Link>
          <span>•</span>
          <Link to="/data-deletion" className="hover:text-forest hover:underline transition-colors">
            Data Deletion
          </Link>
        </div>
      </div>
    </div>
  );
};
