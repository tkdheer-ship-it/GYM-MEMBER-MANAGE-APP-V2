import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '../components/Button';

export const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { setUser } = useAuth();
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!email || !password) {
      setError('Please fill in both email and password.');
      return;
    }

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError('Please enter a valid email address.');
      return;
    }

    setIsSubmitting(true);
    setError('');

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const response = await fetch('/api/auth/login', {
        credentials: 'include',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password, rememberMe }),
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        setUser(data.user);
        navigate(data.user.role === 'super_admin' ? '/super-admin' : '/dashboard', { replace: true });
      } else if (response.status === 403 && data.code === 'EMAIL_VERIFICATION_REQUIRED') {
        const targetEmail = data.email || normalizedEmail;
        navigate(`/verify-email?email=${encodeURIComponent(targetEmail)}`, {
          state: { email: targetEmail }
        });
        return;
      } else {
        setError(data.message || data.error || 'Invalid email or password.');
      }
    } catch (err) {
      setError('Server unavailable. Please try again later.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-paper flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md border border-hairline bg-paper p-8 lg:p-12 shadow-sm animate-in fade-in duration-300">
        <div className="text-center mb-10">
          <h1 className="font-display font-bold text-4xl tracking-tight leading-none text-forest">
            GYM MANAGEMENT
            <span className="block text-sm font-mono mt-2 opacity-70 tracking-widest">ADMIN PORTAL</span>
          </h1>
        </div>

        {error && (
          <div className="mb-6 p-4 border border-coral text-coral bg-coral/5 font-mono text-xs uppercase tracking-widest text-center" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-6">
          <div>
            <label htmlFor="email" className="block font-mono text-[10px] uppercase tracking-widest text-grid mb-2">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full border border-hairline bg-transparent px-4 py-3 font-body text-forest focus:outline-none focus:border-forest transition-colors"
              placeholder="admin@ironparadise.com"
              required
              disabled={isSubmitting}
            />
          </div>

          <div>
            <label htmlFor="password" className="block font-mono text-[10px] uppercase tracking-widest text-grid mb-2">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full border border-hairline bg-transparent px-4 py-3 font-body text-forest focus:outline-none focus:border-forest transition-colors"
              placeholder="••••••••"
              required
              disabled={isSubmitting}
            />
          </div>

          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 border-hairline text-forest focus:ring-forest appearance-none border checked:bg-forest transition-colors cursor-pointer"
                disabled={isSubmitting}
              />
              <span className="font-mono text-[10px] uppercase tracking-widest text-grid">Remember me</span>
            </label>
            
            <button type="button" className="font-mono text-[10px] uppercase tracking-widest text-forest/70 hover:text-forest transition-colors underline">
              Forgot password?
            </button>
          </div>

          <Button type="submit" className="w-full mt-4" disabled={isSubmitting}>
            {isSubmitting ? 'Authenticating...' : 'Login'}
          </Button>          <div className="mt-6 text-center">
            <Link to="/register" className="font-mono text-[10px] uppercase tracking-widest text-forest/70 hover:text-forest transition-colors underline">
              Don't have an account? Create Account
            </Link>
          </div>
        </form>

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
