import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Button } from '../components/Button';

export const Register: React.FC = () => {
  const [ownerName, setOwnerName] = useState('');
  const [gymName, setGymName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  const navigate = useNavigate();

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!ownerName || !gymName || !email || !password || !confirmPassword) {
      setError('Please fill in all fields.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError('Please enter a valid email address.');
      return;
    }

    setIsSubmitting(true);
    setError('');
    setSuccess('');
    
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerName, gymName, email: normalizedEmail, password })
      });
      
      const contentType = response.headers.get('content-type');
      let data: any = {};
      
      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      }

      if (
        data.emailVerificationRequired ||
        data.code === 'EMAIL_VERIFICATION_REQUIRED' ||
        response.status === 201
      ) {
        const targetEmail = data.email || normalizedEmail;
        navigate(`/verify-email?email=${encodeURIComponent(targetEmail)}`, {
          state: {
            email: targetEmail,
            retryAfterSeconds: data.retryAfterSeconds
          }
        });
        return;
      } else if (response.status === 409 || data.code === 'EMAIL_ALREADY_REGISTERED') {
        setError(data.message || 'Email already registered. Please login.');
        setIsSubmitting(false);
      } else if (response.status === 503 || data.code === 'VERIFICATION_EMAIL_SEND_FAILED') {
        setError(data.message || 'We could not send the verification email. Please try again.');
        setIsSubmitting(false);
        return;
      } else if (response.status === 400) {
        setError(data.message || data.error || 'Validation error. Please check your input.');
        setIsSubmitting(false);
      } else {
        setError(data.message || data.error || 'Registration failed. Please try again later.');
        setIsSubmitting(false);
      }
    } catch (err) {
      console.error('Registration error:', err);
      setError('A network error occurred. Please try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-paper flex flex-col items-center justify-center p-4 py-12 overflow-y-auto">
      <div className="w-full max-w-md border border-hairline bg-paper p-8 lg:p-12 shadow-sm animate-in fade-in duration-300 my-auto">
        <div className="text-center mb-10">
          <h1 className="font-display font-bold text-4xl tracking-tight leading-none text-forest">
            GYM MANAGEMENT
            <span className="block text-sm font-mono mt-2 opacity-70 tracking-widest">REGISTRATION</span>
          </h1>
        </div>

        {error && (
          <div className="mb-6 p-4 border border-coral text-coral bg-coral/5 font-mono text-xs uppercase tracking-widest text-center" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-6 p-4 border border-forest text-forest bg-forest/5 font-mono text-xs uppercase tracking-widest text-center" role="alert">
            {success}
          </div>
        )}

        <form onSubmit={handleRegister} className="space-y-6">
          <div>
            <label htmlFor="ownerName" className="block font-mono text-[10px] uppercase tracking-widest text-grid mb-2">Owner Name</label>
            <input
              id="ownerName"
              type="text"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="w-full border border-hairline bg-transparent px-4 py-3 font-body text-forest focus:outline-none focus:border-forest transition-colors"
              placeholder="Jane Doe"
              required
              disabled={isSubmitting}
            />
          </div>
          
          <div>
            <label htmlFor="gymName" className="block font-mono text-[10px] uppercase tracking-widest text-grid mb-2">Gym Name</label>
            <input
              id="gymName"
              type="text"
              value={gymName}
              onChange={(e) => setGymName(e.target.value)}
              className="w-full border border-hairline bg-transparent px-4 py-3 font-body text-forest focus:outline-none focus:border-forest transition-colors"
              placeholder="Iron Paradise"
              required
              disabled={isSubmitting}
            />
          </div>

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
          
          <div>
            <label htmlFor="confirmPassword" className="block font-mono text-[10px] uppercase tracking-widest text-grid mb-2">Confirm Password</label>
            <input
              id="confirmPassword"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full border border-hairline bg-transparent px-4 py-3 font-body text-forest focus:outline-none focus:border-forest transition-colors"
              placeholder="••••••••"
              required
              disabled={isSubmitting}
            />
          </div>

          <Button type="submit" className="w-full mt-4" disabled={isSubmitting}>
            {isSubmitting ? 'Processing...' : 'Create Account'}
          </Button>
          
          <div className="mt-6 text-center">
            <Link to="/login" className="font-mono text-[10px] uppercase tracking-widest text-forest/70 hover:text-forest transition-colors underline">
              Already have an account? Login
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
