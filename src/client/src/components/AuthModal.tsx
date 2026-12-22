import React, { useState } from 'react';
import { ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { DietType, UserProfile } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'shellfish', 'soy', 'gluten'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

interface Props {
  onAuth: (user: UserProfile, token: string) => void;
}

export function AuthModal({ onAuth }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('demo1234');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        setStoredToken(res.token);
        onAuth(res.user, res.token);
      } else {
        const res = await api.signup({
          name,
          email,
          password,
          diet,
          allergens,
          city,
          address: address || undefined,
          default_budget: budget,
        });
        setStoredToken(res.token);
        onAuth(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function quickDemo() {
    setError('');
    setLoading(true);
    try {
      const res = await api.login('demo@twiggy.in', 'demo1234');
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#faf8f5] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-5 bg-white rounded-3xl shadow-xl shadow-stone-900/5 border border-stone-200/80 overflow-hidden">
        {/* Left brand panel */}
        <div className="md:col-span-2 bg-gradient-to-br from-[#f05323] via-[#ea4618] to-[#b92d08] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur px-3 py-1.5 rounded-full text-xs font-semibold tracking-wide">
              <Sparkles className="w-3.5 h-3.5" />
              MCP-powered food agent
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
              Order with natural language or Hinglish, inspect every MCP tool call live, and stay protected with server-side diet, allergen, confirmation, and prompt-injection guardrails.
            </p>
          </div>

          <div className="mt-8 space-y-2.5 text-xs text-orange-50/90">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-amber-200" />
              <span>Allergens, diet rules, closed restaurants, and orders above ₹2,000 are enforced in code.</span>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-amber-200" />
              <span>Remote Streamable HTTP MCP server at <code className="bg-black/20 px-1.5 py-0.5 rounded">/mcp</code> for Claude, Cursor, and MCP Inspector.</span>
            </div>
          </div>
        </div>

        {/* Right form panel */}
        <div className="md:col-span-3 p-8">
          <div className="flex items-center justify-between mb-6">
            <div className="inline-flex rounded-xl bg-stone-100 p-1">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); }}
                className={`px-4 py-1.5 text-sm font-semibold rounded-lg transition ${
                  mode === 'login' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => { setMode('signup'); setError(''); }}
                className={`px-4 py-1.5 text-sm font-semibold rounded-lg transition ${
                  mode === 'signup' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Sign up
              </button>
            </div>
            <button
              type="button"
              onClick={quickDemo}
              disabled={loading}
              className="text-xs font-semibold text-[#f05323] hover:text-[#d94316] bg-[#fff2ec] px-3 py-1.5 rounded-lg transition cursor-pointer"
            >
              Try demo account →
            </button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Full name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Nair"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                />
              </div>
            )}

            <div className={mode === 'signup' ? 'grid sm:grid-cols-2 gap-3' : 'space-y-4'}>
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
                <label className="block text-xs font-semibold text-stone-600 mb-1">Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                />
              </div>
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                    >
                      {CITIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as DietType)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Default budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value) || 500)}
                      className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Delivery address (optional)</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={`Default central address in ${city}`}
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/30 focus:border-[#f05323]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1.5">Allergens to strictly block</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                            active
                              ? 'bg-rose-50 border-rose-300 text-rose-700'
                              : 'bg-stone-50 border-stone-200 text-stone-600 hover:border-stone-300'
                          }`}
                        >
                          {active ? '✕ ' : '+ '}{a.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs px-3.5 py-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#f05323] hover:bg-[#d94316] disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl transition shadow-md shadow-orange-500/20 cursor-pointer"
            >
              {loading ? 'Please wait…' : mode === 'login' ? 'Sign in to Genie' : 'Create account'}
            </button>

            {mode === 'login' && (
              <p className="text-[11px] text-stone-500 text-center">
                Pre-seeded demo: <code className="bg-stone-100 px-1.5 py-0.5 rounded">demo@twiggy.in</code> / <code className="bg-stone-100 px-1.5 py-0.5 rounded">demo1234</code> (Veg · No peanut · Bengaluru · 2 past orders for “your usual”)
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
