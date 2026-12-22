import React, { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Mail,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { DietType, UserProfile, VerificationMeta } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'shellfish', 'soy', 'gluten'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

type AuthView = 'login' | 'signup' | 'phone' | 'forgot' | 'verify_email';

interface Props {
  onAuth: (user: UserProfile, token: string) => void;
}

function passwordScore(pw: string): { score: number; label: string; color: string } {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^a-zA-Z0-9]/.test(pw)) s++;
  if (s <= 1) return { score: s, label: 'Weak', color: 'bg-rose-500' };
  if (s <= 3) return { score: s, label: 'Fair', color: 'bg-amber-600' };
  return { score: s, label: 'Strong', color: 'bg-[#2b6a4b]' };
}

export function AuthModal({ onAuth }: Props) {
  const [view, setView] = useState<AuthView>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [budget, setBudget] = useState(500);

  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [verificationMeta, setVerificationMeta] = useState<VerificationMeta | null>(null);
  const [pendingUser, setPendingUser] = useState<{ user: UserProfile; token: string } | null>(null);

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  const resetMessages = () => {
    setError('');
    setInfo('');
  };

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await api.login(email, password);
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await api.signup({
        name,
        email,
        phone: phone.trim() || undefined,
        password,
        diet,
        allergens,
        city,
        address: address || undefined,
        default_budget: budget,
      });
      setStoredToken(res.token);
      setPendingUser({ user: res.user, token: res.token });
      setVerificationMeta(res.verification);
      setOtpCode('');
      setView('verify_email');
      setInfo(`We sent a 6-digit verification code to ${res.user.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyEmail(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await api.verifyEmail(otpCode);
      onAuth(res.user, pendingUser?.token || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setLoading(false);
    }
  }

  async function handleResendEmail() {
    resetMessages();
    setLoading(true);
    try {
      const res = await api.resendVerification();
      if (res.verification) {
        setVerificationMeta(res.verification);
        setInfo('A new 6-digit verification code has been sent.');
      } else {
        setInfo(res.message || 'Already verified.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend code');
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestPhoneOtp(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await api.requestLoginOtp(phone);
      setOtpSent(true);
      setVerificationMeta(res.verification);
      setInfo(`Verification code sent to ${res.phone}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyPhoneOtp(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await api.verifyLoginOtp(phone, otpCode, name || undefined, city);
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      if (!otpSent) {
        const res = await api.forgotPassword(email);
        setOtpSent(true);
        if (res.verification) setVerificationMeta(res.verification);
        setInfo(res.message);
      } else {
        const res = await api.resetPassword(email, otpCode, newPassword);
        setOtpSent(false);
        setVerificationMeta(null);
        setOtpCode('');
        setNewPassword('');
        setView('login');
        setInfo(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password');
    } finally {
      setLoading(false);
    }
  }

  const strength = passwordScore(view === 'forgot' ? newPassword : password);

  return (
    <div className="min-h-screen bg-[#f7f5f0] flex items-center justify-center p-4 md:p-8">
      <div className="w-full max-w-5xl grid md:grid-cols-12 bg-white rounded-[28px] shadow-[0_24px_64px_rgba(23,33,28,0.09)] border border-[#e4ded2] overflow-hidden">
        {/* Editorial food photograph panel */}
        <div className="md:col-span-6 relative min-h-[260px] md:min-h-[600px] bg-[#17211c] overflow-hidden">
          <img
            src="/images/dining-hero.jpg"
            alt="Curated spread of fresh Indian dishes on warm linen"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#17211c]/90 via-[#17211c]/30 to-[#17211c]/20" />
          <div className="absolute inset-0 p-7 md:p-10 flex flex-col justify-between text-white">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-white/95 text-[#17211c] flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-[#c4542d]" />
              </div>
              <span className="font-display text-xl font-semibold tracking-tight">Twiggy Genie</span>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] uppercase tracking-[0.2em] font-semibold text-amber-200/90">
                Personal Dining Assistant
              </p>
              <h1 className="font-display text-3xl md:text-4xl font-semibold leading-[1.12]">
                Describe what you feel like eating. We&apos;ll handle the rest.
              </h1>
              <p className="text-sm text-stone-200/90 leading-relaxed max-w-sm">
                Tell Genie your budget, spice preference, delivery window, or allergies across 120 kitchens in 6 cities.
              </p>
            </div>
          </div>
        </div>

        {/* Auth form */}
        <div className="md:col-span-6 p-7 sm:p-10 flex flex-col justify-center">
          {view !== 'verify_email' && (
            <div className="mb-6">
              <h2 className="font-display text-2xl font-semibold text-[#17211c]">
                {view === 'login' ? 'Welcome back' : view === 'phone' ? 'Sign in with OTP' : view === 'signup' ? 'Create your dining profile' : 'Reset password'}
              </h2>
              <p className="text-xs text-[#64695f] mt-1">
                {view === 'signup' ? 'Already have an account? ' : 'New here? '}
                <button
                  type="button"
                  onClick={() => {
                    setView(view === 'signup' ? 'login' : 'signup');
                    setOtpSent(false);
                    setVerificationMeta(null);
                    setOtpCode('');
                    resetMessages();
                  }}
                  className="font-semibold text-[#c4542d] hover:underline cursor-pointer"
                >
                  {view === 'signup' ? 'Sign in' : 'Create an account'}
                </button>
              </p>

              <div className="mt-5 inline-flex rounded-full bg-[#f7f5f0] p-1 border border-[#e4ded2]">
                {(
                  [
                    ['login', 'Password'],
                    ['phone', 'Phone OTP'],
                    ['signup', 'Sign up'],
                  ] as Array<[AuthView, string]>
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setView(k);
                      setOtpSent(false);
                      setVerificationMeta(null);
                      setOtpCode('');
                      resetMessages();
                    }}
                    className={`px-4 py-1.5 text-xs font-semibold rounded-full transition cursor-pointer ${
                      view === k ? 'bg-[#17211c] text-white' : 'text-[#64695f] hover:text-[#17211c]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {verificationMeta?.simulated_code && (
            <div className="mb-4 rounded-2xl bg-[#efeae0] border border-[#e4ded2] px-4 py-3 text-xs text-[#17211c] flex items-center justify-between gap-2">
              <span>
                Verification code:{' '}
                <code className="font-mono font-bold bg-white px-2 py-0.5 rounded border border-[#d6cfc0]">
                  {verificationMeta.simulated_code}
                </code>
              </span>
              <button
                type="button"
                onClick={() => setOtpCode(verificationMeta.simulated_code || '')}
                className="shrink-0 px-3 py-1 rounded-full bg-[#17211c] text-white text-[11px] font-semibold cursor-pointer"
              >
                Use code
              </button>
            </div>
          )}

          {info && (
            <div className="mb-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-[#2b6a4b] text-xs px-4 py-2.5 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{info}</span>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs px-4 py-2.5">
              {error}
            </div>
          )}

          {view === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#5b625c] mb-1.5">Email address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] focus:bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#c4542d]/25 focus:border-[#c4542d]"
                />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-xs font-medium text-[#5b625c]">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setView('forgot');
                      setOtpSent(false);
                      setVerificationMeta(null);
                      resetMessages();
                    }}
                    className="text-[11px] font-semibold text-[#c4542d] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] focus:bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#c4542d]/25 focus:border-[#c4542d]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#17211c] hover:bg-[#23322a] disabled:opacity-60 text-white font-semibold py-3 rounded-full text-sm transition cursor-pointer"
              >
                {loading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}

          {view === 'phone' && (
            <form onSubmit={otpSent ? handleVerifyPhoneOtp : handleRequestPhoneOtp} className="space-y-4">
              <div className="flex items-center gap-2 text-xs text-[#5b625c] bg-[#f7f5f0] rounded-xl p-3 border border-[#e4ded2]">
                <Smartphone className="w-4 h-4 text-[#c4542d] shrink-0" />
                <span>Enter a 10-digit mobile number to receive a one-time code.</span>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5b625c] mb-1.5">Mobile number</label>
                <input
                  required
                  disabled={otpSent}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3.5 py-2.5 text-sm disabled:opacity-60"
                />
              </div>
              {otpSent && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#5b625c] mb-1.5">6-digit code</label>
                    <input
                      required
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-[#dfd9cc] px-3.5 py-2.5 text-sm font-mono tracking-widest"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name (new accounts)"
                      className="rounded-xl border border-[#dfd9cc] px-3 py-2 text-xs"
                    />
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="rounded-xl border border-[#dfd9cc] px-3 py-2 text-xs bg-white"
                    >
                      {CITIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                </>
              )}
              <div className="flex gap-2">
                {otpSent && (
                  <button
                    type="button"
                    onClick={() => { setOtpSent(false); setOtpCode(''); setVerificationMeta(null); resetMessages(); }}
                    className="px-4 py-2.5 rounded-full border border-[#dfd9cc] text-xs font-semibold text-[#5b625c] cursor-pointer"
                  >
                    Change
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 bg-[#17211c] hover:bg-[#23322a] disabled:opacity-60 text-white font-semibold py-2.5 rounded-full text-sm transition cursor-pointer"
                >
                  {loading ? 'Please wait…' : otpSent ? 'Verify & Continue' : 'Send code'}
                </button>
              </div>
            </form>
          )}

          {view === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">Full name</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Priya Nair" className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">Phone (optional)</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3 py-2 text-sm" />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">Email</label>
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">Password</label>
                  <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8+ chars, letter & digit" className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3 py-2 text-sm" />
                  {password && (
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 h-1 rounded-full bg-[#e4ded2] overflow-hidden">
                        <div className={`h-full transition-all ${strength.color}`} style={{ width: `${Math.min(100, strength.score * 20)}%` }} />
                      </div>
                      <span className="text-[10px] font-semibold text-[#5b625c]">{strength.label}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">City</label>
                  <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-xl border border-[#dfd9cc] px-3 py-2 text-sm bg-white">
                    {CITIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">Diet</label>
                  <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)} className="w-full rounded-xl border border-[#dfd9cc] px-3 py-2 text-sm bg-white">
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5b625c] mb-1">Budget (₹)</label>
                  <input type="number" min={100} max={10000} value={budget} onChange={(e) => setBudget(Number(e.target.value) || 500)} className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3 py-2 text-sm" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5b625c] mb-1">Delivery address (optional)</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={`Street, landmark in ${city}`} className="w-full rounded-xl border border-[#dfd9cc] bg-[#faf9f6] px-3 py-2 text-sm" />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5b625c] mb-1.5">Allergies to avoid</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                          active ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-[#f7f5f0] border-[#e4ded2] text-[#5b625c]'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#17211c] hover:bg-[#23322a] disabled:opacity-60 text-white font-semibold py-3 rounded-full text-sm transition cursor-pointer"
              >
                {loading ? 'Creating profile…' : 'Create account'}
              </button>
            </form>
          )}

          {view === 'verify_email' && (
            <form onSubmit={handleVerifyEmail} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[#efeae0] text-[#c4542d] flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display font-semibold text-xl text-[#17211c]">Verify your email</h2>
                  <p className="text-xs text-[#64695f]">Enter the 6-digit code sent to {pendingUser?.user.email}</p>
                </div>
              </div>
              <input
                required
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full rounded-xl border border-[#dfd9cc] px-4 py-3 text-lg font-mono tracking-widest text-center"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={loading || otpCode.length !== 6}
                  className="flex-1 bg-[#17211c] hover:bg-[#23322a] disabled:opacity-50 text-white font-semibold py-3 rounded-full text-sm cursor-pointer"
                >
                  {loading ? 'Verifying…' : 'Verify & continue'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResendEmail}
                  className="px-5 py-3 rounded-full border border-[#dfd9cc] text-xs font-semibold text-[#17211c] cursor-pointer"
                >
                  Resend
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (pendingUser) onAuth(pendingUser.user, pendingUser.token);
                }}
                className="w-full text-xs font-medium text-[#64695f] hover:text-[#17211c] cursor-pointer"
              >
                Skip for now
              </button>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#c4542d]" />
                <h2 className="font-display font-semibold text-xl text-[#17211c]">Reset password</h2>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5b625c] mb-1.5">Email address</label>
                <input
                  type="email"
                  required
                  disabled={otpSent}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-[#dfd9cc] px-3.5 py-2.5 text-sm disabled:opacity-60"
                />
              </div>
              {otpSent && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#5b625c] mb-1.5">6-digit code</label>
                    <input
                      required
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-[#dfd9cc] px-3.5 py-2.5 text-sm font-mono tracking-widest"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5b625c] mb-1.5">New password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="8+ chars, letter & digit"
                      className="w-full rounded-xl border border-[#dfd9cc] px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setView('login'); setOtpSent(false); setVerificationMeta(null); resetMessages(); }}
                  className="px-4 py-2.5 rounded-full border border-[#dfd9cc] text-xs font-semibold text-[#5b625c] cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 bg-[#17211c] hover:bg-[#23322a] disabled:opacity-60 text-white font-semibold py-2.5 rounded-full text-sm cursor-pointer"
                >
                  {loading ? 'Please wait…' : otpSent ? 'Update password' : 'Send code'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
