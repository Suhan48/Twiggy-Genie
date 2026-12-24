import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Inbox,
  KeyRound,
  Lock,
  MapPin,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { AddressMapPicker } from './AddressMapPicker';
import type {
  AuditLogEntry,
  DietType,
  SessionInfo,
  SimulatedInboxMessage,
  UserProfile,
} from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'shellfish', 'soy', 'gluten'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

type DialogTab = 'profile' | 'address' | 'security' | 'inbox' | 'apps';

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
  const [lat, setLat] = useState(user.lat);
  const [lng, setLng] = useState(user.lng);
  const [budget, setBudget] = useState(user.default_budget);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [emailOtp, setEmailOtp] = useState('');
  const [emailOtpHint, setEmailOtpHint] = useState('');
  const [phoneOtp, setPhoneOtp] = useState('');
  const [phoneOtpHint, setPhoneOtpHint] = useState('');

  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');

  const [inbox, setInbox] = useState<SimulatedInboxMessage[]>([]);

  const [tokenLabel, setTokenLabel] = useState('Personal assistant');
  const [accessKey, setAccessKey] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    setName(user.name);
    setPhone(user.phone || '');
    setDiet(user.diet);
    setAllergens(user.allergens);
    setCity(user.city);
    setAddress(user.address);
    setLat(user.lat);
    setLng(user.lng);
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
        lat,
        lng,
        default_budget: budget,
      });
      onSaved(res.user);
      setMsg('Preferences saved.');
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
      setMsg(res.verification ? 'Verification code sent (also shown in Messages).' : res.message || 'Verified.');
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
      setMsg('Email verified.');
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
      setMsg(`OTP sent to ${res.phone} (also shown in Messages).`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send OTP');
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
      setMsg('Mobile number verified.');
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
      setErr(e instanceof Error ? e.message : 'Password update failed');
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
    setMsg(`Signed out ${res.revoked} other device(s).`);
    const s = await api.listSessions();
    setSessions(s.sessions);
  }

  async function generateKey() {
    const res = await api.issueMcpToken(tokenLabel || 'Connected app');
    setAccessKey(res.token);
  }

  function copyText(label: string, value: string) {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopied(label);
    setTimeout(() => setCopied(''), 1800);
  }

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      aria-labelledby="profile-dialog-title"
      style={{ maxWidth: 'min(95vw, 640px)' }}
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between shrink-0">
          <div>
            <h1 id="profile-dialog-title" className="font-display font-extrabold text-lg text-[#17211c]">
              My Account
            </h1>
            <p className="text-xs text-[#686b78]">Manage your preferences, address, verification, and devices.</p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close account"
            className="p-2 rounded-xl hover:bg-stone-100 text-[#686b78] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 flex gap-5 border-b border-stone-100 overflow-x-auto shrink-0">
          {(
            [
              ['profile', 'Profile', ShieldCheck],
              ['address', 'Address & Map', MapPin],
              ['security', 'Security', Lock],
              ['inbox', 'Messages', Inbox],
              ['apps', 'Linked Apps', KeyRound],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => { setTab(id); setMsg(''); setErr(''); }}
              className={`pb-2.5 text-xs font-bold border-b-2 transition whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                tab === id ? 'border-[#c4542d] text-[#c4542d]' : 'border-transparent text-[#686b78] hover:text-[#17211c]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="p-6 overflow-y-auto thin-scroll flex-1 space-y-4">
          {msg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3.5 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#2b6a4b]" /> {msg}
            </div>
          )}
          {err && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs px-3.5 py-2">{err}</div>
          )}

          {tab === 'profile' && (
            <div className="space-y-5">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-stone-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#17211c] truncate">{user.email || 'No email added'}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        user.email_verified ? 'bg-emerald-50 text-[#2b6a4b]' : 'bg-orange-50 text-[#c4542d]'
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
                        <button type="button" onClick={confirmEmailCode} className="px-2.5 py-1 rounded-lg bg-[#c4542d] text-white text-[11px] font-bold cursor-pointer">
                          Verify
                        </button>
                      </div>
                      <button type="button" onClick={sendEmailCode} className="text-[11px] text-[#c4542d] font-bold cursor-pointer">
                        Send code {emailOtpHint ? `(${emailOtpHint})` : ''}
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-stone-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#17211c] truncate">{user.phone || 'No mobile added'}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        user.phone_verified ? 'bg-emerald-50 text-[#2b6a4b]' : 'bg-stone-100 text-[#686b78]'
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
                          placeholder="6-digit OTP"
                          className="flex-1 rounded-lg border border-stone-200 px-2 py-1 text-xs font-mono"
                        />
                        <button type="button" onClick={confirmPhoneCode} disabled={!phone} className="px-2.5 py-1 rounded-lg bg-[#c4542d] disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer">
                          Verify
                        </button>
                      </div>
                      <button type="button" onClick={sendPhoneCode} disabled={!phone} className="text-[11px] text-[#c4542d] disabled:opacity-40 font-bold cursor-pointer">
                        Send OTP {phoneOtpHint ? `(${phoneOtpHint})` : ''}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <form onSubmit={saveProfile} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">Name</label>
                    <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">Mobile (+91)</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">City</label>
                    <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white">
                      {CITIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">Food preference</label>
                    <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white">
                      <option value="veg">Pure Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#686b78] mb-1">Meal budget (₹)</label>
                    <input type="number" min={100} max={20000} value={budget} onChange={(e) => setBudget(Number(e.target.value) || 500)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#686b78]">Delivery address</label>
                    <button
                      type="button"
                      onClick={() => setTab('address')}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#c4542d] hover:underline cursor-pointer"
                    >
                      <MapPin className="w-3 h-3" /> Pick on live map
                    </button>
                  </div>
                  <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm" />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#686b78] mb-1.5">Allergies to avoid</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]))}
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                            active ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-stone-50 border-stone-200 text-[#686b78]'
                          }`}
                        >
                          {active ? '✕ ' : '+ '}{a.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button type="submit" disabled={saving} className="px-5 py-2.5 rounded-xl bg-[#c4542d] hover:bg-[#a64321] text-white text-xs font-bold cursor-pointer">
                    {saving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'address' && (
            <div className="space-y-3">
              <p className="text-xs text-[#686b78]">
                Set your exact delivery address manually, search a street/pincode, or pin your live GPS location on the map.
              </p>
              <AddressMapPicker
                address={address}
                city={city}
                lat={lat}
                lng={lng}
                saving={saving}
                onChange={(next) => {
                  setAddress(next.address);
                  setCity(next.city);
                  setLat(next.lat);
                  setLng(next.lng);
                }}
                onSave={async (next) => {
                  setSaving(true);
                  setMsg('');
                  setErr('');
                  try {
                    const res = await api.updateProfile({
                      address: next.address,
                      city: next.city,
                      lat: next.lat,
                      lng: next.lng,
                    });
                    onSaved(res.user);
                    setMsg('Delivery location saved — distances & ETAs updated!');
                  } catch (e) {
                    setErr(e instanceof Error ? e.message : 'Could not save location');
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-5 text-xs">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-[#17211c]">Signed-in devices ({sessions.length})</h2>
                  <button type="button" onClick={handleLogoutOthers} className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer">
                    Sign out other devices
                  </button>
                </div>
                <div className="space-y-2">
                  {sessions.map((s) => (
                    <div key={s.id} className="rounded-xl border border-stone-200 p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-[#17211c]">{s.label}</span>
                          {s.is_current && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-[#2b6a4b] text-[10px] font-bold">This device</span>}
                        </div>
                        <p className="text-[10.5px] text-[#686b78] truncate mt-0.5">
                          Expires {new Date(s.expires_at).toLocaleDateString()}
                        </p>
                      </div>
                      {!s.is_current && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(s.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Remove device"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <form onSubmit={handleChangePassword} className="rounded-xl border border-stone-200 p-3.5 space-y-2.5">
                <h2 className="font-bold text-[#17211c]">
                  {user.has_password ? 'Change password' : 'Set a password'}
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
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#17211c] text-white text-[11px] font-bold cursor-pointer">
                  {user.has_password ? 'Update password' : 'Save password'}
                </button>
              </form>

              <div className="space-y-2">
                <h2 className="font-bold text-[#17211c]">Recent account activity</h2>
                <div className="rounded-xl border border-stone-200 divide-y divide-stone-100 max-h-44 overflow-y-auto thin-scroll">
                  {auditLogs.length === 0 ? (
                    <p className="p-3 text-[#686b78]">No recent activity.</p>
                  ) : (
                    auditLogs.map((l) => (
                      <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#282c3f]">
                          {l.event.toLowerCase().replace(/_/g, ' ')}
                        </span>
                        <span className="text-[10px] text-[#686b78] shrink-0">{new Date(l.created_at).toLocaleString()}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'inbox' && (
            <div className="space-y-3 text-xs">
              {inbox.length === 0 ? (
                <p className="text-center py-6 text-[#686b78]">No messages yet.</p>
              ) : (
                inbox.map((m) => (
                  <div key={m.id} className="rounded-xl border border-stone-200 p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#17211c]">{m.subject}</span>
                      <span className="px-1.5 py-0.5 rounded bg-stone-100 text-[#686b78] text-[9.5px] font-bold uppercase">
                        {m.channel}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#686b78]">To: {m.target}</p>
                    <p className="text-xs text-[#282c3f] pt-1">{m.body}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'apps' && (
            <div className="space-y-4 text-xs">
              <p className="text-[#686b78] leading-relaxed">
                Generate a personal access key to order from Twiggy using an external assistant. You can revoke any key anytime under <strong>Security</strong>.
              </p>
              <div className="flex gap-2">
                <input
                  value={tokenLabel}
                  onChange={(e) => setTokenLabel(e.target.value)}
                  placeholder="App name"
                  className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-xs"
                />
                <button type="button" onClick={generateKey} className="px-4 py-2 rounded-xl bg-[#c4542d] text-white font-bold cursor-pointer">
                  Create key
                </button>
              </div>
              {accessKey && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between gap-2">
                  <code className="font-mono text-[11px] text-emerald-900 break-all">{accessKey}</code>
                  <button type="button" onClick={() => copyText('key', accessKey)} className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 font-semibold cursor-pointer">
                    {copied === 'key' ? <Check className="w-3 h-3 text-[#2b6a4b]" /> : <Copy className="w-3 h-3" />} Copy
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
