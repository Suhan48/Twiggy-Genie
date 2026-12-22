import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, ShieldCheck, X } from 'lucide-react';
import { api } from '../api';
import type { DietType, UserProfile } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'shellfish', 'soy', 'gluten'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

interface Props {
  open: boolean;
  user: UserProfile;
  onClose: () => void;
  onSaved: (user: UserProfile) => void;
}

export function ProfileMcpDialog({ open, user, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'profile' | 'mcp'>('profile');
  const [name, setName] = useState(user.name);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [budget, setBudget] = useState(user.default_budget);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [mcpToken, setMcpToken] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    setName(user.name);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setCity(user.city);
    setAddress(user.address);
    setBudget(user.default_budget);
  }, [user]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  // Fallback light-dismiss for browsers without <dialog closedby="any"> (Safari)
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => { pressedOutside = isOutside(e); };
    const onUp = (e: PointerEvent) => { if (pressedOutside && isOutside(e)) dlg.close(); };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, []);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await api.updateProfile({
        name,
        diet,
        allergens,
        city,
        address,
        default_budget: budget,
      });
      onSaved(res.user);
      setSavedMsg('Profile saved! Guardrails now use your updated settings.');
    } finally {
      setSaving(false);
    }
  }

  async function generateMcpToken() {
    const res = await api.issueMcpToken();
    setMcpToken(res.token);
  }

  function copyText(label: string, value: string) {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopied(label);
    setTimeout(() => setCopied(''), 1800);
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3001';
  const claudeSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: `${origin}/mcp`,
          headers: {
            Authorization: `Bearer ${mcpToken || '<YOUR_TOKEN>'}`,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      aria-labelledby="profile-dialog-title"
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
          <div>
            <h1 id="profile-dialog-title" className="font-display font-bold text-lg text-stone-900">
              Profile & MCP Connect
            </h1>
            <p className="text-xs text-stone-500">Guardrails enforce your diet, allergens, and address server-side.</p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close settings"
            className="p-2 rounded-xl hover:bg-stone-100 text-stone-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 flex gap-2 border-b border-stone-100">
          <button
            type="button"
            onClick={() => setTab('profile')}
            className={`pb-2.5 px-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'profile' ? 'border-[#f05323] text-[#f05323]' : 'border-transparent text-stone-500 hover:text-stone-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 inline mr-1" /> Safety profile
          </button>
          <button
            type="button"
            onClick={() => setTab('mcp')}
            className={`pb-2.5 px-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'mcp' ? 'border-[#f05323] text-[#f05323]' : 'border-transparent text-stone-500 hover:text-stone-800'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 inline mr-1" /> Connect Claude / Cursor (MCP)
          </button>
        </div>

        {tab === 'profile' ? (
          <form onSubmit={saveProfile} className="p-6 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">City</label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white"
                >
                  {CITIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Dietary rule (enforced in code)</label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietType)}
                  className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain-friendly only</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Default budget (₹)</label>
                <input
                  type="number"
                  min={100}
                  max={20000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value) || 500)}
                  className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Delivery address</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1.5">Hard-blocked allergens</label>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_OPTIONS.map((a) => {
                  const active = allergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() =>
                        setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]))
                      }
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer ${
                        active
                          ? 'bg-rose-50 border-rose-300 text-rose-700'
                          : 'bg-stone-50 border-stone-200 text-stone-600'
                      }`}
                    >
                      {active ? '✕ ' : '+ '}{a.replace('_', ' ')}
                    </button>
                  );
                })}
              </div>
            </div>

            {savedMsg && <p className="text-xs text-emerald-700 font-medium">{savedMsg}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-stone-600 hover:bg-stone-100 cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-[#f05323] hover:bg-[#d94316] text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-6 space-y-4 text-xs">
            <p className="text-stone-600 leading-relaxed">
              Connect Claude Desktop, Cursor, or MCP Inspector to your live Twiggy Genie account over Streamable HTTP.
            </p>
            <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">MCP endpoint</p>
                <code className="text-stone-900 font-mono">{origin}/mcp</code>
              </div>
              <button
                type="button"
                onClick={() => copyText('url', `${origin}/mcp`)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 cursor-pointer"
              >
                {copied === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                Copy
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-semibold text-stone-700">Personal MCP bearer token</span>
                <button
                  type="button"
                  onClick={generateMcpToken}
                  className="text-[#f05323] hover:text-[#d94316] font-semibold cursor-pointer"
                >
                  {mcpToken ? 'Regenerate token' : 'Generate 30-day token'}
                </button>
              </div>
              {mcpToken && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 flex items-center justify-between gap-2">
                  <code className="font-mono text-[11px] text-emerald-900 break-all">{mcpToken}</code>
                  <button
                    type="button"
                    onClick={() => copyText('tok', mcpToken)}
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-emerald-200 cursor-pointer"
                  >
                    {copied === 'tok' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    Copy
                  </button>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-semibold text-stone-700">MCP client config JSON</span>
                <button
                  type="button"
                  onClick={() => copyText('cfg', claudeSnippet)}
                  className="inline-flex items-center gap-1 text-stone-600 hover:text-stone-900 cursor-pointer"
                >
                  {copied === 'cfg' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  Copy JSON
                </button>
              </div>
              <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto">
                {claudeSnippet}
              </pre>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
