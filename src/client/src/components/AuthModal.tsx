import React, { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Mail,
  MapPin,
  Smartphone,
  UtensilsCrossed,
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
  if (s <= 3) return { score: s, label: 'Fair', color: 'bg-amber-500' };
  return { score: s, label: 'Strong', color: 'bg-[#1ba672]' };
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
    <div className="min-h-screen bg-[#f4f5f7] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-5 bg-white rounded-3xl shadow-xl shadow-stone-900/8 border border-stone-200/70 overflow-hidden">
        {/* Swiggy-inspired orange brand hero */}
        <div className="md:col-span-2 bg-[#fc8019] text-white p-8 flex flex-col justify-between relative overflow-hidden">
          <div className="absolute -right-14 -bottom-14 w-56 h-56 rounded-full bg-white/10" />
          <div className="absolute -left-10 top-24 w-28 h-28 rounded-full bg-amber-300/20" />
          <div className="relative">
            <div className="flex items-center gap-2.5">
              <div className="w-11 h-11 rounded-2xl bg-white text-[#fc8019] flex items-center justify-center shadow-lg">
                <UtensilsCrossed className="w-6 h-6" />
              </div>
              <span className="font-display text-2xl font-extrabold tracking-tight">Twiggy</span>
            </div>
            <h1 className="mt-8 font-display text-3xl font-extrabold leading-tight">
              Great food, delivered fast.
            </h1>
            <p className="mt-3 text-sm text-orange-50/95 leading-relaxed">
              Order from top restaurants across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune — tailored to your taste, diet, and allergies.
            </p>
          </div>

          <div className="relative mt-8 flex flex-wrap gap-2 text-[11px] font-semibold">
            {['🍲 Biryani', '🥞 Dosas', '🍜 Chinese', '🍨 Desserts', '🥗 Healthy'].map((pill) => (
              <span key={pill} className="px-2.5 py-1 rounded-full bg-white/20 backdrop-blur-xs">
                {pill}
              </span>
            ))}
          </div>
          <p className="relative mt-4 text-xs text-orange-50/90 inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" /> Delivering across 6 major cities in India
          </p>
        </div>

        {/* Auth form */}
        <div className="md:col-span-3 p-7 sm:p-8 flex flex-col justify-center">
          {view !== 'verify_email' && (
            <div className="mb-6">
              <h2 className="font-display text-2xl font-extrabold text-[#02060c]">
                {view === 'login' ? 'Login' : view === 'phone' ? 'Login with OTP' : view === 'signup' ? 'Create account' : 'Reset password'}
              </h2>
              <p className="text-xs text-[#686b78] mt-1">
                {view === 'signup' ? 'Already have an account? ' : 'New to Twiggy? '}
                <button
                  type="button"
                  onClick={() => {
                    setView(view === 'signup' ? 'login' : 'signup');
                    setOtpSent(false);
                    setVerificationMeta(null);
                    setOtpCode('');
                    resetMessages();
                  }}
                  className="font-bold text-[#fc8019] hover:underline cursor-pointer"
                >
                  {view === 'signup' ? 'Sign in' : 'Create an account'}
                </button>
              </p>

              <div className="mt-4 inline-flex rounded-xl bg-stone-100 p-1">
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
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer ${
                      view === k ? 'bg-white text-[#02060c] shadow-sm' : 'text-[#686b78] hover:text-[#282c3f]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {verificationMeta?.simulated_code && (
            <div className="mb-4 rounded-xl bg-[#fff4ea] border border-orange-200 px-3.5 py-2.5 text-xs text-[#282c3f] flex items-center justify-between gap-2">
              <span>
                Your one-time verification code is{' '}
                <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-orange-300 text-[#02060c]">
                  {verificationMeta.simulated_code}
                </code>
              </span>
              <button
                type="button"
                onClick={() => setOtpCode(verificationMeta.simulated_code || '')}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-[#fc8019] text-white text-[11px] font-bold cursor-pointer"
              >
                Use code
              </button>
            </div>
          )}

          {info && (
            <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3.5 py-2.5 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1ba672]" />
              <span>{info}</span>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs px-3.5 py-2.5">
              {error}
            </div>
          )}

          {view === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#686b78] mb-1">Email address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#fc8019]/30 focus:border-[#fc8019]"
                />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-xs font-semibold text-[#686b78]">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setView('forgot');
                      setOtpSent(false);
                      setVerificationMeta(null);
                      resetMessages();
                    }}
                    className="text-[11px] font-bold text-[#fc8019] hover:underline cursor-pointer"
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
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#fc8019]/30 focus:border-[#fc8019]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#fc8019] hover:bg-[#e56f0f] disabled:opacity-60 text-white font-bold py-3 rounded-xl uppercase tracking-wide text-xs transition shadow-md shadow-orange-500/20 cursor-pointer"
              >
                {loading ? 'Signing in…' : 'Login'}
              </button>
            </form>
          )}

          {view === 'phone' && (
            <form onSubmit={otpSent ? handleVerifyPhoneOtp : handleRequestPhoneOtp} className="space-y-4">
              <div className="flex items-center gap-2 text-xs text-[#686b78] bg-stone-50 rounded-xl p-3 border border-stone-200/70">
                <Smartphone className="w-4 h-4 text-[#fc8019] shrink-0" />
                <span>Enter your 10-digit mobile number to continue.</span>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#686b78] mb-1">Mobile number</label>
                <input
                  required
                  disabled={otpSent}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-3 text-sm disabled:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-[#fc8019]/30"
                />
              </div>
              {otpSent && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">6-digit OTP</label>
                    <input
                      required
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-stone-200 px-3.5 py-3 text-sm font-mono tracking-widest"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name (new users)"
                      className="rounded-xl border border-stone-200 px-3 py-2.5 text-xs"
                    />
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="rounded-xl border border-stone-200 px-3 py-2.5 text-xs bg-white"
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
                    className="px-4 py-3 rounded-xl border border-stone-200 text-xs font-semibold text-[#686b78] cursor-pointer"
                  >
                    Change
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 bg-[#fc8019] hover:bg-[#e56f0f] disabled:opacity-60 text-white font-bold py-3 rounded-xl uppercase tracking-wide text-xs transition cursor-pointer"
                >
                  {loading ? 'Please wait…' : otpSent ? 'Verify & Continue' : 'Send OTP'}
                </button>
              </div>
            </form>
          )}

          {view === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">Full name</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Priya Nair" className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">Phone (optional)</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm" />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">Email</label>
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">Password</label>
                  <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8+ chars, letter & digit" className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm" />
                  {password && (
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 h-1 rounded-full bg-stone-200 overflow-hidden">
                        <div className={`h-full transition-all ${strength.color}`} style={{ width: `${Math.min(100, strength.score * 20)}%` }} />
                      </div>
                      <span className="text-[10px] font-semibold text-[#686b78]">{strength.label}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">City</label>
                  <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white">
                    {CITIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">Food preference</label>
                  <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)} className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white">
                    <option value="veg">Pure Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1">Meal budget (₹)</label>
                  <input type="number" min={100} max={10000} value={budget} onChange={(e) => setBudget(Number(e.target.value) || 500)} className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#686b78] mb-1">Delivery address (optional)</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={`Street, landmark in ${city}`} className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm" />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#686b78] mb-1">Allergies to avoid</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                          active ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-stone-50 border-stone-200 text-[#686b78]'
                        }`}
                      >
                        {active ? '✕ ' : '+ '}{a.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#fc8019] hover:bg-[#e56f0f] disabled:opacity-60 text-white font-bold py-3 rounded-xl uppercase tracking-wide text-xs transition shadow-md shadow-orange-500/20 cursor-pointer"
              >
                {loading ? 'Creating account…' : 'Continue'}
              </button>
            </form>
          )}

          {view === 'verify_email' && (
            <form onSubmit={handleVerifyEmail} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#fff4ea] text-[#fc8019] flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-lg text-[#02060c]">Verify your email</h2>
                  <p className="text-xs text-[#686b78]">Enter the 6-digit code for {pendingUser?.user.email}</p>
                </div>
              </div>
              <input
                required
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full rounded-xl border border-stone-200 px-4 py-3 text-lg font-mono tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-[#fc8019]/30"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={loading || otpCode.length !== 6}
                  className="flex-1 bg-[#fc8019] hover:bg-[#e56f0f] disabled:opacity-50 text-white font-bold py-3 rounded-xl uppercase text-xs cursor-pointer"
                >
                  {loading ? 'Verifying…' : 'Verify & Order'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResendEmail}
                  className="px-4 py-3 rounded-xl border border-stone-200 text-xs font-semibold text-[#282c3f] cursor-pointer"
                >
                  Resend
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (pendingUser) onAuth(pendingUser.user, pendingUser.token);
                }}
                className="w-full text-[11px] font-semibold text-[#686b78] hover:text-[#282c3f] cursor-pointer"
              >
                Skip for now
              </button>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#fc8019]" />
                <h2 className="font-display font-bold text-base text-[#02060c]">Reset your password</h2>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#686b78] mb-1">Email address</label>
                <input
                  type="email"
                  required
                  disabled={otpSent}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm disabled:bg-stone-50"
                />
              </div>
              {otpSent && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">6-digit code</label>
                    <input
                      required
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm font-mono tracking-widest"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">New password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="8+ chars, letter & digit"
                      className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setView('login'); setOtpSent(false); setVerificationMeta(null); resetMessages(); }}
                  className="px-4 py-2.5 rounded-xl border border-stone-200 text-xs font-semibold text-[#686b78] cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 bg-[#fc8019] hover:bg-[#e56f0f] disabled:opacity-60 text-white font-bold py-2.5 rounded-xl uppercase text-xs cursor-pointer"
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
