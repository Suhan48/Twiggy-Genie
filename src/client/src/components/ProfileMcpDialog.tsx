import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Inbox,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AuditLogEntry,
  DietType,
  SessionInfo,
  SimulatedInboxMessage,
  UserProfile,
} from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'shellfish', 'soy', 'gluten'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

type DialogTab = 'profile' | 'security' | 'inbox' | 'mcp';

interface Props {
  open: boolean;
  initialTab?: DialogTab;
  user: UserProfile;
  onClose: () => void;
  onSaved: (user: UserProfile) => void;
}

export function ProfileMcpDialog({ open, initialTab = 'profile', user, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<DialogTab>(initialTab);
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || '');
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [budget, setBudget] = useState(user.default_budget);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Verification OTP controls
  const [emailOtp, setEmailOtp] = useState('');
  const [emailOtpHint, setEmailOtpHint] = useState('');
  const [phoneOtp, setPhoneOtp] = useState('');
  const [phoneOtpHint, setPhoneOtpHint] = useState('');

  // Security & Sessions state
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');

  // Simulated inbox
  const [inbox, setInbox] = useState<SimulatedInboxMessage[]>([]);

  // MCP token issuer
  const [tokenLabel, setTokenLabel] = useState('Claude Desktop');
  const [mcpToken, setMcpToken] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    setName(user.name);
    setPhone(user.phone || '');
    setDiet(user.diet);
    setAllergens(user.allergens);
    setCity(user.city);
    setAddress(user.address);
    setBudget(user.default_budget);
  }, [user]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setMsg('');
      setErr('');
    }
  }, [open, initialTab]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'security') {
      api.listSessions().then((r) => setSessions(r.sessions)).catch(() => {});
      api.auditLogs().then((r) => setAuditLogs(r.logs)).catch(() => {});
    }
    if (tab === 'inbox') {
      api.simulatedInbox().then((r) => setInbox(r.messages)).catch(() => {});
    }
  }, [open, tab]);

  // Fallback light-dismiss for browsers without <dialog closedby="any">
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
    setMsg('');
    setErr('');
    try {
      const res = await api.updateProfile({
        name,
        phone: phone.trim() ? phone.trim() : null,
        diet,
        allergens,
        city,
        address,
        default_budget: budget,
      });
      onSaved(res.user);
      setMsg('Profile saved! Guardrails now enforce these settings.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function sendEmailCode() {
    setErr('');
    setMsg('');
    try {
      const res = await api.resendVerification();
      if (res.verification?.simulated_code) setEmailOtpHint(res.verification.simulated_code);
      setMsg(res.verification ? 'Verification code issued (check Simulated Inbox tab).' : res.message || 'Verified.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send code');
    }
  }

  async function confirmEmailCode() {
    setErr('');
    setMsg('');
    try {
      const res = await api.verifyEmail(emailOtp);
      onSaved(res.user);
      setEmailOtp('');
      setEmailOtpHint('');
      setMsg('Email verified!');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Invalid code');
    }
  }

  async function sendPhoneCode() {
    setErr('');
    setMsg('');
    try {
      const res = await api.requestPhoneVerifyOtp(phone);
      if (res.verification?.simulated_code) setPhoneOtpHint(res.verification.simulated_code);
      setMsg(`OTP issued for ${res.phone} (check Simulated Inbox tab).`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send SMS OTP');
    }
  }

  async function confirmPhoneCode() {
    setErr('');
    setMsg('');
    try {
      const res = await api.verifyPhoneOtp(phone, phoneOtp);
      onSaved(res.user);
      setPhoneOtp('');
      setPhoneOtpHint('');
      setMsg('Phone number verified!');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Invalid OTP');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await api.changePassword(curPw, newPw);
      setCurPw('');
      setNewPw('');
      setMsg(res.message);
      const s = await api.listSessions();
      setSessions(s.sessions);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Password change failed');
    }
  }

  async function handleRevoke(tokenId: string) {
    await api.revokeSession(tokenId);
    const [s, l] = await Promise.all([api.listSessions(), api.auditLogs()]);
    setSessions(s.sessions);
    setAuditLogs(l.logs);
  }

  async function handleLogoutOthers() {
    const res = await api.logoutAll(true);
    setMsg(`Revoked ${res.revoked} other session(s)/token(s).`);
    const s = await api.listSessions();
    setSessions(s.sessions);
  }

  async function generateMcpToken() {
    const res = await api.issueMcpToken(tokenLabel || 'mcp-client');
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
      style={{ maxWidth: 'min(95vw, 680px)' }}
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <h1 id="profile-dialog-title" className="font-display font-bold text-lg text-stone-900">
                Account, Security & MCP
              </h1>
              {user.is_demo_user && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold uppercase">
                  Demo account
                </span>
              )}
            </div>
            <p className="text-xs text-stone-500">Verification, session revocation, audit trail, simulated inbox & MCP tokens.</p>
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

        <div className="px-6 pt-3 flex gap-4 border-b border-stone-100 overflow-x-auto shrink-0">
          {(
            [
              ['profile', 'Profile & Verify', ShieldCheck],
              ['security', 'Security & Sessions', Lock],
              ['inbox', 'Simulated Inbox', Inbox],
              ['mcp', 'MCP Connect', KeyRound],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => { setTab(id); setMsg(''); setErr(''); }}
              className={`pb-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                tab === id ? 'border-[#f05323] text-[#f05323]' : 'border-transparent text-stone-500 hover:text-stone-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="p-6 overflow-y-auto thin-scroll flex-1 space-y-4">
          {msg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3.5 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {msg}
            </div>
          )}
          {err && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs px-3.5 py-2">{err}</div>
          )}

          {tab === 'profile' && (
            <div className="space-y-5">
              {/* Verification cards */}
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-stone-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-800 truncate">{user.email || 'No email'}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        user.email_verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {user.email_verified ? 'Verified' : 'Unverified'}
                    </span>
                  </div>
                  {!user.email_verified && user.email && (
                    <div className="space-y-1.5">
                      <div className="flex gap-1.5">
                        <input
                          value={emailOtp}
                          onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="6-digit code"
                          className="flex-1 rounded-lg border border-stone-200 px-2 py-1 text-xs font-mono"
                        />
                        <button type="button" onClick={confirmEmailCode} className="px-2.5 py-1 rounded-lg bg-[#f05323] text-white text-[11px] font-semibold cursor-pointer">
                          Verify
                        </button>
                      </div>
                      <button type="button" onClick={sendEmailCode} className="text-[11px] text-[#f05323] font-semibold cursor-pointer">
                        Send code {emailOtpHint ? `(Sim: ${emailOtpHint})` : ''}
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-stone-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-800 truncate">{user.phone || 'No phone linked'}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        user.phone_verified ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {user.phone_verified ? 'Verified' : 'Unverified'}
                    </span>
                  </div>
                  {!user.phone_verified && (
                    <div className="space-y-1.5">
                      <div className="flex gap-1.5">
                        <input
                          value={phoneOtp}
                          onChange={(e) => setPhoneOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="SMS OTP"
                          className="flex-1 rounded-lg border border-stone-200 px-2 py-1 text-xs font-mono"
                        />
                        <button type="button" onClick={confirmPhoneCode} disabled={!phone} className="px-2.5 py-1 rounded-lg bg-[#f05323] disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer">
                          Verify
                        </button>
                      </div>
                      <button type="button" onClick={sendPhoneCode} disabled={!phone} className="text-[11px] text-[#f05323] disabled:opacity-40 font-semibold cursor-pointer">
                        Send OTP {phoneOtpHint ? `(Sim: ${phoneOtpHint})` : ''}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <form onSubmit={saveProfile} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Name</label>
                    <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Mobile (+91)</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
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
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Dietary rule</label>
                    <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white">
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain-friendly</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Default budget (₹)</label>
                    <input type="number" min={100} max={20000} value={budget} onChange={(e) => setBudget(Number(e.target.value) || 500)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Delivery address</label>
                  <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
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
                          onClick={() => setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]))}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer ${
                            active ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-stone-50 border-stone-200 text-stone-600'
                          }`}
                        >
                          {active ? '✕ ' : '+ '}{a.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-[#f05323] hover:bg-[#d94316] text-white text-xs font-semibold cursor-pointer">
                    {saving ? 'Saving…' : 'Save profile'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-5 text-xs">
              {/* Active sessions & MCP tokens */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold text-stone-900">Active sessions & MCP tokens ({sessions.length})</h2>
                  <button type="button" onClick={handleLogoutOthers} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                    Revoke all other devices
                  </button>
                </div>
                <div className="space-y-2">
                  {sessions.map((s) => (
                    <div key={s.id} className="rounded-xl border border-stone-200 p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-stone-900">{s.label}</span>
                          <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 text-[10px] font-mono uppercase">{s.scope}</span>
                          {s.is_current && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">This device</span>}
                        </div>
                        <p className="text-[10.5px] text-stone-500 truncate mt-0.5">
                          IP: {s.ip_address || 'local'} · Expires {new Date(s.expires_at).toLocaleDateString()}
                        </p>
                      </div>
                      {!s.is_current && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(s.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Revoke token"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Change Password */}
              <form onSubmit={handleChangePassword} className="rounded-xl border border-stone-200 p-3.5 space-y-2.5">
                <h2 className="font-semibold text-stone-900">
                  {user.has_password ? 'Change password' : 'Set account password'}
                </h2>
                <div className={`grid gap-2 ${user.has_password ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                  {user.has_password && (
                    <input
                      type="password"
                      required
                      value={curPw}
                      onChange={(e) => setCurPw(e.target.value)}
                      placeholder="Current password"
                      className="rounded-lg border border-stone-200 px-3 py-2 text-xs"
                    />
                  )}
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    placeholder="New password (8+ chars, letter + digit)"
                    className="rounded-lg border border-stone-200 px-3 py-2 text-xs"
                  />
                </div>
                <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-stone-900 text-white text-[11px] font-semibold cursor-pointer">
                  {user.has_password ? 'Update password & revoke others' : 'Set password'}
                </button>
              </form>

              {/* Audit trail */}
              <div className="space-y-2">
                <h2 className="font-semibold text-stone-900">Security audit log</h2>
                <div className="rounded-xl border border-stone-200 divide-y divide-stone-100 max-h-48 overflow-y-auto thin-scroll">
                  {auditLogs.length === 0 ? (
                    <p className="p-3 text-stone-500">No security events logged yet.</p>
                  ) : (
                    auditLogs.map((l) => (
                      <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span
                            className={`font-mono text-[10.5px] font-bold ${
                              l.severity === 'critical' ? 'text-rose-700' : l.severity === 'warn' ? 'text-amber-700' : 'text-stone-800'
                            }`}
                          >
                            {l.event}
                          </span>
                          <span className="text-[10px] text-stone-400 ml-2">{l.ip_address || 'local'}</span>
                        </div>
                        <span className="text-[10px] text-stone-400 shrink-0">{new Date(l.created_at).toLocaleString()}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'inbox' && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900 flex items-start gap-2">
                <FlaskConical className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  <strong>Simulation mode:</strong> Because no external SMTP or SMS gateway is configured, verification codes and OTPs are stored hashed in SQLite and displayed here instead of sending real messages.
                </span>
              </div>
              {inbox.length === 0 ? (
                <p className="text-center py-6 text-stone-500">No simulated emails or SMS OTPs yet for your account.</p>
              ) : (
                inbox.map((m) => (
                  <div key={m.id} className="rounded-xl border border-stone-200 p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-stone-900">{m.subject}</span>
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9.5px] font-bold uppercase">
                        {m.channel} · {m.delivered_mode}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">To: {m.target}</p>
                    <p className="text-xs text-stone-700 pt-1">{m.body}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'mcp' && (
            <div className="space-y-4 text-xs">
              <p className="text-stone-600 leading-relaxed">
                Issue a dedicated, revocable 30-day Bearer token for Claude Desktop, Cursor, or MCP Inspector. You can inspect or revoke tokens anytime under <strong>Security & Sessions</strong>.
              </p>
              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">MCP endpoint (Bearer required)</p>
                  <code className="text-stone-900 font-mono">{origin}/mcp</code>
                </div>
                <button type="button" onClick={() => copyText('url', `${origin}/mcp`)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 cursor-pointer">
                  {copied === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} Copy
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  value={tokenLabel}
                  onChange={(e) => setTokenLabel(e.target.value)}
                  placeholder="Token label (e.g. Claude Desktop)"
                  className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-xs"
                />
                <button type="button" onClick={generateMcpToken} className="px-4 py-2 rounded-xl bg-[#f05323] text-white font-semibold cursor-pointer">
                  Generate token
                </button>
              </div>

              {mcpToken && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 flex items-center justify-between gap-2">
                  <code className="font-mono text-[11px] text-emerald-900 break-all">{mcpToken}</code>
                  <button type="button" onClick={() => copyText('tok', mcpToken)} className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-emerald-200 cursor-pointer">
                    {copied === 'tok' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />} Copy
                  </button>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-semibold text-stone-700">MCP client config JSON</span>
                  <button type="button" onClick={() => copyText('cfg', claudeSnippet)} className="inline-flex items-center gap-1 text-stone-600 hover:text-stone-900 cursor-pointer">
                    {copied === 'cfg' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />} Copy JSON
                  </button>
                </div>
                <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto">
                  {claudeSnippet}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
