import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Plus, ShieldCheck, Users, X } from 'lucide-react';
import { api, subscribeGroupStream } from '../api';
import { getDishPhoto } from '../foodPhotos';
import type { Dish, GroupOrder, Restaurant, UserProfile } from '../types';

interface ModalProps {
  open: boolean;
  user: UserProfile;
  onClose: () => void;
  onLoadedToCart: () => Promise<void>;
}

export function GroupOrderDialog({ open, user, onClose, onLoadedToCart }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(`${user.name.split(' ')[0]}'s Team Lunch`);
  const [activeGroup, setActiveGroup] = useState<GroupOrder | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  useEffect(() => {
    if (!activeGroup) return;
    return subscribeGroupStream(activeGroup.code, setActiveGroup);
  }, [activeGroup?.code]);

  async function create() {
    setBusy(true);
    setError('');
    try {
      const g = await api.createGroupOrder({ title, enforce_host_diet: true });
      setActiveGroup(g);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create group order');
    } finally {
      setBusy(false);
    }
  }

  async function loadIntoCart() {
    if (!activeGroup) return;
    setBusy(true);
    setError('');
    try {
      await api.checkoutGroupOrder(activeGroup.code);
      await onLoadedToCart();
      ref.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load group cart');
    } finally {
      setBusy(false);
    }
  }

  const shareUrl = activeGroup
    ? `${window.location.origin}/?group=${activeGroup.code}`
    : '';

  return (
    <dialog ref={ref} {...({ closedby: 'any' } as Record<string, string>)} onClose={onClose} aria-labelledby="group-dlg-title">
      <div className="bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#c4542d]" />
            <h1 id="group-dlg-title" className="font-display font-bold text-lg text-stone-900">Group Order</h1>
          </div>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Close group order" className="p-2 rounded-xl hover:bg-stone-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {!activeGroup ? (
            <>
              <p className="text-xs text-stone-600">
                Share a link with friends so everyone adds their own dish. Host safety locks (<strong>{user.diet}</strong>
                {user.allergens.length ? `, no ${user.allergens.join('/')}` : ''}) apply to every friend&apos;s pick automatically.
              </p>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Group order title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm"
                />
              </div>
              {error && <p className="text-xs text-rose-600">{error}</p>}
              <button
                type="button"
                disabled={busy}
                onClick={create}
                className="w-full py-2.5 rounded-xl bg-[#c4542d] hover:bg-[#a64321] text-white text-sm font-semibold cursor-pointer"
              >
                {busy ? 'Creating…' : 'Create shareable group link'}
              </button>
            </>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#efeae0] border border-orange-200 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#a64321]">{activeGroup.title}</span>
                  <span className="font-mono font-bold bg-white px-2 py-0.5 rounded">{activeGroup.code}</span>
                </div>
                <div className="flex items-center gap-2">
                  <input readOnly value={shareUrl} className="flex-1 bg-white rounded-lg px-2.5 py-1.5 text-[11px] font-mono border border-orange-200" />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(shareUrl).catch(() => {});
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-stone-900 text-white text-xs font-semibold cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-52 overflow-y-auto thin-scroll">
                {activeGroup.items.length === 0 ? (
                  <p className="text-xs text-stone-500 text-center py-4">
                    Waiting for friends to add dishes via the link…
                  </p>
                ) : (
                  activeGroup.items.map((it) => (
                    <div key={it.id} className="flex items-center justify-between text-xs border border-stone-200 rounded-xl px-3 py-2">
                      <span>
                        <strong className="text-stone-900">{it.participant_name}</strong> added {it.quantity}× {it.dish_name}
                      </span>
                      <span className="font-semibold">₹{it.line_total}</span>
                    </div>
                  ))
                )}
              </div>

              {error && <p className="text-xs text-rose-600">{error}</p>}

              <div className="flex justify-between items-center pt-2 border-t border-stone-100">
                <span className="text-sm font-display font-bold">Subtotal: ₹{activeGroup.subtotal}</span>
                <button
                  type="button"
                  disabled={busy || activeGroup.items.length === 0}
                  onClick={loadIntoCart}
                  className="px-4 py-2 rounded-xl bg-[#c4542d] hover:bg-[#a64321] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  Load into my cart & preview
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** Public friend join view rendered when URL has ?group=CODE */
export function GroupJoinPage({ code, onExit }: { code: string; onExit: () => void }) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function refresh() {
    const data = await api.getGroupOrderMenu(code);
    setGroup(data.group);
    if (data.menu) {
      setDishes(data.menu.dishes);
      setRestaurants([]);
    } else if (data.restaurants) {
      setRestaurants(data.restaurants);
      setDishes([]);
    }
  }

  useEffect(() => {
    refresh().catch((e) => setErr(e.message));
    const unsub = subscribeGroupStream(code, (g) => {
      setGroup(g);
      if (g.restaurant_id) refresh().catch(() => {});
    });
    return unsub;
  }, [code]);

  async function pickDish(dish: Dish) {
    if (!name.trim()) {
      setErr('Please enter your name first.');
      return;
    }
    setErr('');
    setMsg('');
    try {
      await api.addGroupOrderItem(code, name.trim(), dish.id, 1);
      setMsg(`Added ${dish.name} for ${name.trim()}!`);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add item');
    }
  }

  return (
    <div className="min-h-screen bg-[#faf8f5] p-4 md:p-8">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#c4542d]" />
            <h1 className="font-display font-bold text-xl">{group?.title || `Group Order ${code}`}</h1>
          </div>
          <button type="button" onClick={onExit} className="text-xs font-semibold text-stone-600 hover:text-stone-900 cursor-pointer">
            Open Twiggy →
          </button>
        </div>

        {group && (
          <div className="rounded-2xl bg-white border border-stone-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-stone-600 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Safety lock: <strong>{group.diet_lock}</strong>
              {group.allergens_lock.length > 0 && ` · No ${group.allergens_lock.join(', ')}`}
              {group.restaurant_name && ` · Locked to ${group.restaurant_name}`}
            </div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name (e.g. Rohan)"
              className="rounded-xl border border-stone-200 px-3 py-1.5 text-sm"
            />
          </div>
        )}

        {msg && <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-4 py-2">{msg}</div>}
        {err && <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs px-4 py-2">{err}</div>}

        {group && group.items.length > 0 && (
          <div className="rounded-2xl bg-white border border-stone-200 p-4 space-y-2">
            <h2 className="font-semibold text-xs text-stone-500 uppercase tracking-wider">Added so far (₹{group.subtotal})</h2>
            {group.items.map((it) => (
              <div key={it.id} className="flex justify-between text-xs">
                <span><strong>{it.participant_name}</strong>: {it.quantity}× {it.dish_name}</span>
                <span className="font-semibold">₹{it.line_total}</span>
              </div>
            ))}
          </div>
        )}

        {dishes.length > 0 ? (
          <div className="grid sm:grid-cols-2 gap-3">
            {dishes.map((d) => (
              <div key={d.id} className="rounded-2xl bg-white border border-stone-200 p-3 flex items-center gap-3">
                <img
                  src={getDishPhoto(d.name, group?.title)}
                  alt={d.name}
                  className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#e4ded2]"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-stone-900 truncate">{d.name}</p>
                  <p className="text-xs text-stone-500">₹{d.price} · spice {d.spice_level}/5</p>
                </div>
                <button
                  type="button"
                  onClick={() => pickDish(d)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#efeae0] text-[#c4542d] hover:bg-[#c4542d] hover:text-white text-xs font-semibold cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {restaurants.map((r) => (
              <div key={r.id} className="rounded-2xl bg-white border border-stone-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-sm">{r.name}</p>
                  <span className="text-xs text-stone-500">★{r.rating}</span>
                </div>
                <p className="text-xs text-stone-500">{r.cuisine}</p>
                <div className="space-y-2 pt-1">
                  {(r.matching_dishes || []).slice(0, 3).map((d) => (
                    <div key={d.id} className="flex items-center gap-2 text-xs">
                      <img
                        src={getDishPhoto(d.name, r.cuisine)}
                        alt={d.name}
                        className="w-9 h-9 rounded-lg object-cover shrink-0 border border-[#e4ded2]"
                      />
                      <span className="truncate flex-1">{d.name} (₹{d.price})</span>
                      <button
                        type="button"
                        onClick={() => pickDish(d)}
                        className="shrink-0 px-2.5 py-1 rounded-lg bg-[#efeae0] text-[#c4542d] hover:bg-[#c4542d] hover:text-white font-semibold cursor-pointer"
                      >
                        + Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
