import React, { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Mail,
  ShieldCheck,
  Smartphone,
  Sparkles,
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
  return { score: s, label: 'Strong', color: 'bg-emerald-600' };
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
      setError(err instanceof Error ? err.message : 'Login failed');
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
      setInfo(
        res.verification.delivered_mode === 'REAL'
          ? `We sent a 6-digit verification code to ${res.user.email}.`
          : `Account created. Enter the 6-digit verification code for ${res.user.email}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign up failed');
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
      const token = pendingUser?.token || '';
      onAuth(res.user, token);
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
        setInfo('Fresh 6-digit verification code sent.');
      } else {
        setInfo(res.message || 'Already verified.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resend failed');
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
      setInfo(
        res.existing_user
          ? `Verification code sent to ${res.phone}.`
          : `New number detected — enter the code to create your account.`
      );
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
      setError(err instanceof Error ? err.message : 'Password reset failed');
    } finally {
      setLoading(false);
    }
  }

  const strength = passwordScore(view === 'forgot' ? newPassword : password);

  return (
    <div className="min-h-screen bg-[#faf8f5] flex items-center justify-center p-4">
      <div className="w-full max-w-5xl grid md:grid-cols-5 bg-white rounded-3xl shadow-xl shadow-stone-900/5 border border-stone-200/80 overflow-hidden">
        <div className="md:col-span-2 bg-gradient-to-br from-[#f05323] via-[#ea4618] to-[#b92d08] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur px-3 py-1.5 rounded-full text-xs font-semibold tracking-wide">
              <Sparkles className="w-3.5 h-3.5" />
              Order via chat or MCP
            </div>
            <div className="mt-6 flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white text-[#f05323] flex items-center justify-center shadow-lg">
                <UtensilsCrossed className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight">Twiggy Genie</h1>
                <p className="text-xs text-orange-100">6 cities · 120 kitchens · 3,000 dishes</p>
              </div>
            </div>
            <p className="mt-6 text-sm text-orange-50/95 leading-relaxed">
              Order food in natural language or Hinglish, connect Claude Desktop or Cursor over MCP, and protect every meal with server-enforced diet, allergen, budget, and confirmation checks.
            </p>
          </div>

          <div className="mt-8 space-y-2.5 text-xs text-orange-50/90">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-amber-200" />
              <span>Protected with salted <code>scrypt</code> passwords, <code>HttpOnly</code> sessions, hashed 6-digit OTPs, brute-force lockout, and per-device token revocation.</span>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-amber-200" />
              <span>Connect any MCP client to <code>/mcp</code> with your personal revocable Bearer token.</span>
            </div>
          </div>
        </div>

        <div className="md:col-span-3 p-7 sm:p-8 flex flex-col justify-between">
          <div>
            {view !== 'verify_email' && (
              <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                <div className="inline-flex rounded-xl bg-stone-100 p-1">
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
                        view === k ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {verificationMeta?.simulated_code && (
              <div className="mb-4 rounded-xl bg-stone-50 border border-stone-200 px-3.5 py-2.5 text-xs text-stone-800 flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">Verification code</p>
                  <p className="text-[11px] text-stone-500">
                    Use code{' '}
                    <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-stone-300 text-stone-900">
                      {verificationMeta.simulated_code}
                    </code>{' '}
                    (expires in 10 min)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOtpCode(verificationMeta.simulated_code || '')}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-stone-900 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Fill
                </button>
              </div>
            )}

            {info && (
              <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3.5 py-2.5 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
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
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-semibold text-stone-600">Password</label>
                    <button
                      type="button"
                      onClick={() => {
                        setView('forgot');
                        setOtpSent(false);
                        setVerificationMeta(null);
                        resetMessages();
                      }}
                      className="text-[11px] font-semibold text-[#f05323] hover:underline cursor-pointer"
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
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#f05323] hover:bg-[#d94316] disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl transition shadow-md shadow-orange-500/20 cursor-pointer"
                >
                  {loading ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            )}

            {view === 'phone' && (
              <form onSubmit={otpSent ? handleVerifyPhoneOtp : handleRequestPhoneOtp} className="space-y-4">
                <div className="flex items-center gap-2 text-xs text-stone-600 bg-stone-50 rounded-xl p-3 border border-stone-200/70">
                  <Smartphone className="w-4 h-4 text-[#f05323] shrink-0" />
                  <span>Sign in or create your account using a 10-digit Indian mobile number (+91).</span>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Mobile number</label>
                  <input
                    required
                    disabled={otpSent}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="9876543210 or +919876543210"
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm disabled:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-[#f05323]/30"
                  />
                </div>
                {otpSent && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">6-digit OTP code</label>
                      <input
                        required
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="123456"
                        className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-[#f05323]/30"
                      />
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Your name (if new user)"
                        className="rounded-xl border border-stone-200 px-3 py-2 text-xs"
                      />
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="rounded-xl border border-stone-200 px-3 py-2 text-xs bg-white"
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
                      className="px-4 py-2.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-600 cursor-pointer"
                    >
                      Change
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 bg-[#f05323] hover:bg-[#d94316] disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl transition cursor-pointer"
                  >
                    {loading ? 'Please wait…' : otpSent ? 'Verify OTP & Sign in' : 'Send 6-digit OTP'}
                  </button>
                </div>
              </form>
            )}

            {view === 'signup' && (
              <form onSubmit={handleSignup} className="space-y-3.5">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Full name</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Priya Nair"
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Phone (optional)</label>
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="9876543210"
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Password <span className="text-[10px] text-stone-400">(8+ chars, letter + digit)</span>
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create a strong password"
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                    {password && (
                      <div className="mt-1 flex items-center gap-2">
                        <div className="flex-1 h-1 rounded-full bg-stone-200 overflow-hidden">
                          <div className={`h-full transition-all ${strength.color}`} style={{ width: `${Math.min(100, strength.score * 20)}%` }} />
                        </div>
                        <span className="text-[10px] font-semibold text-stone-500">{strength.label}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">City</label>
                    <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white">
                      {CITIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Diet</label>
                    <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white">
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value) || 500)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Delivery address (optional)</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={`Default central address in ${city}`}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Allergens to strictly block</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                            active ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-stone-50 border-stone-200 text-stone-600'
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
                  className="w-full bg-[#f05323] hover:bg-[#d94316] disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl transition shadow-md shadow-orange-500/20 cursor-pointer"
                >
                  {loading ? 'Creating account…' : 'Create account & verify email'}
                </button>
              </form>
            )}

            {view === 'verify_email' && (
              <form onSubmit={handleVerifyEmail} className="space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#fff2ec] text-[#f05323] flex items-center justify-center">
                    <Mail className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-display font-bold text-base text-stone-900">Verify your email</h2>
                    <p className="text-xs text-stone-500">Enter the 6-digit code sent to {pendingUser?.user.email}</p>
                  </div>
                </div>
                <input
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit code"
                  className="w-full rounded-xl border border-stone-200 px-4 py-3 text-base font-mono tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-[#f05323]/30"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={loading || otpCode.length !== 6}
                    className="flex-1 bg-[#f05323] hover:bg-[#d94316] disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl cursor-pointer"
                  >
                    {loading ? 'Verifying…' : 'Verify & continue'}
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleResendEmail}
                    className="px-4 py-2.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                  >
                    Resend
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (pendingUser) onAuth(pendingUser.user, pendingUser.token);
                  }}
                  className="w-full text-[11px] font-semibold text-stone-500 hover:text-stone-800 cursor-pointer"
                >
                  Skip for now (verify later in Account & Security)
                </button>
              </form>
            )}

            {view === 'forgot' && (
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-[#f05323]" />
                  <h2 className="font-display font-bold text-base text-stone-900">Reset your password</h2>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Account email</label>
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
                      <label className="block text-xs font-semibold text-stone-600 mb-1">6-digit reset code</label>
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
                      <label className="block text-xs font-semibold text-stone-600 mb-1">New password (8+ chars, letter + number)</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                  </>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setView('login'); setOtpSent(false); setVerificationMeta(null); resetMessages(); }}
                    className="px-4 py-2.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-600 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 bg-[#f05323] hover:bg-[#d94316] disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl cursor-pointer"
                  >
                    {loading ? 'Please wait…' : otpSent ? 'Reset password & revoke sessions' : 'Send reset code'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="mt-6 pt-3 border-t border-stone-100 text-[10.5px] text-stone-400 flex items-center justify-between gap-2">
            <span>HttpOnly sessions · Bearer MCP auth</span>
            <span>Rate-limited & audited</span>
          </div>
        </div>
      </div>
    </div>
  );
}
