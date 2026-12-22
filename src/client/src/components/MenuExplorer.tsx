import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Flame,
  Plus,
  Search,
  ShieldAlert,
  Star,
} from 'lucide-react';
import { api } from '../api';
import type { Dish, Restaurant, UserProfile } from '../types';

const CUISINES = [
  'All',
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Desserts',
  'Seafood',
];

interface Props {
  user: UserProfile;
  onCartChange: () => Promise<void>;
}

export function MenuExplorer({ user, onCartChange }: Props) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [showClosed, setShowClosed] = useState(true);
  const [selected, setSelected] = useState<{ restaurant: Restaurant; dishes: Dish[]; safe_dishes: number; total_dishes: number } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  async function loadList() {
    setLoading(true);
    try {
      const res = await api.searchRestaurants({
        city: user.city,
        query: query || undefined,
        cuisine: cuisine === 'All' ? undefined : cuisine,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        open_only: !showClosed,
        include_closed: showClosed,
        limit: 40,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadList();
  }, [user.city, cuisine, showClosed]);

  async function openRestaurant(id: string) {
    setFeedback(null);
    const menu = await api.getMenu(id, false);
    setSelected(menu);
  }

  async function addDish(dish: Dish) {
    setFeedback(null);
    try {
      await api.addToCart(dish.id, 1, false);
      await onCartChange();
      setFeedback({ kind: 'ok', text: `Added ${dish.name} to cart.` });
    } catch (e) {
      setFeedback({ kind: 'err', text: e instanceof Error ? e.message : 'Blocked by guardrail' });
    }
  }

  if (selected) {
    const r = selected.restaurant;
    return (
      <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6 space-y-4">
        <button
          type="button"
          onClick={() => { setSelected(null); setFeedback(null); }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 hover:text-stone-900 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back to restaurants
        </button>

        <div className="rounded-2xl bg-white border border-stone-200 p-5 shadow-xs space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-xl font-bold text-stone-900">{r.name}</h2>
                <span className="text-[11px] font-mono text-stone-400">{r.id}</span>
                {!r.is_open && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                    Closed
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                {r.cuisine} · {r.city} · {r.distance_km} km · ~{r.eta_minutes} min ETA · {r.open_hours}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold">
              <Star className="w-3.5 h-3.5 fill-emerald-600" /> {r.rating}
            </div>
          </div>

          <p className="text-xs text-stone-600">{r.description}</p>

          {r.injection_detected && (
            <div className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] px-3 py-1.5 font-medium">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              Prompt-injection text was detected and stripped from this listing description.
            </div>
          )}

          <p className="text-[11px] text-stone-500 pt-1">
            Showing {selected.total_dishes} dishes ({selected.safe_dishes} safe for your <strong>{user.diet}</strong> profile).
          </p>
        </div>

        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-medium border ${
              feedback.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          {selected.dishes.map((d) => (
            <div
              key={d.id}
              className={`rounded-2xl border p-4 bg-white flex flex-col justify-between gap-3 ${
                d.safe_for_user ? 'border-stone-200/90' : 'border-rose-200/70 bg-rose-50/20 opacity-85'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-3 h-3 rounded-sm border shrink-0 flex items-center justify-center ${
                        d.veg_type === 'veg' ? 'border-emerald-600' : d.veg_type === 'egg' ? 'border-amber-500' : 'border-rose-600'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          d.veg_type === 'veg' ? 'bg-emerald-600' : d.veg_type === 'egg' ? 'bg-amber-500' : 'bg-rose-600'
                        }`}
                      />
                    </span>
                    <h3 className="font-semibold text-sm text-stone-900">{d.name}</h3>
                  </div>
                  <span className="font-display font-bold text-sm text-stone-900">₹{d.price}</span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                  <span className="inline-flex items-center gap-0.5"><Star className="w-3 h-3 text-amber-500 fill-amber-500" /> {d.rating}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-0.5"><Clock className="w-3 h-3" /> {d.eta_minutes}m</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-0.5 text-orange-600">
                    <Flame className="w-3 h-3" /> {d.spice_level}/5
                  </span>
                  {d.jain_friendly && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">Jain</span>
                  )}
                  {d.allergens.map((a) => (
                    <span key={a} className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 text-[10px]">
                      {a.replace('_', ' ')}
                    </span>
                  ))}
                </div>

                {!d.safe_for_user && (
                  <p className="mt-2 text-[11px] text-rose-700 font-medium">
                    Guardrail: {d.safety_issues[0]}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => addDish(d)}
                className={`w-full inline-flex items-center justify-center gap-1 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  !r.is_open || !d.safe_for_user
                    ? 'bg-stone-100 text-stone-500 hover:bg-rose-50 hover:text-rose-700'
                    : 'bg-[#fff2ec] text-[#f05323] hover:bg-[#f05323] hover:text-white'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                {!r.is_open ? 'Restaurant closed (test block)' : !d.safe_for_user ? 'Try add (test guardrail)' : 'Add to cart'}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[200px] relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadList()}
            placeholder={`Search dishes or restaurants in ${user.city}…`}
            className="w-full rounded-xl border border-stone-200 bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <input
          type="number"
          value={maxPrice}
          onChange={(e) => setMaxPrice(e.target.value)}
          placeholder="Max ₹"
          className="w-24 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm"
        />
        <input
          type="number"
          value={maxEta}
          onChange={(e) => setMaxEta(e.target.value)}
          placeholder="Max min"
          className="w-24 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={loadList}
          className="px-4 py-2 rounded-xl bg-stone-900 text-white text-xs font-semibold cursor-pointer"
        >
          Apply
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1.5 overflow-x-auto thin-scroll pb-1">
          {CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCuisine(c)}
              className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap border transition cursor-pointer ${
                cuisine === c
                  ? 'bg-[#f05323] border-[#f05323] text-white'
                  : 'bg-white border-stone-200 text-stone-600 hover:border-stone-300'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showClosed}
            onChange={(e) => setShowClosed(e.target.checked)}
            className="accent-[#f05323]"
          />
          Show closed
        </label>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-stone-500">Loading restaurants in {user.city}…</div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {restaurants.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => openRestaurant(r.id)}
              className={`text-left rounded-2xl border p-4 bg-white hover:shadow-md transition cursor-pointer flex flex-col justify-between ${
                r.is_open ? 'border-stone-200/90 hover:border-[#f05323]/50' : 'border-stone-200 bg-stone-50/80 opacity-80'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display font-bold text-sm text-stone-900">{r.name}</h3>
                    <p className="text-[11px] text-stone-500">{r.cuisine} · {r.id}</p>
                  </div>
                  <span className="inline-flex items-center gap-0.5 text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                    <Star className="w-3 h-3 fill-emerald-600" /> {r.rating}
                  </span>
                </div>
                <p className="text-xs text-stone-600 mt-2 line-clamp-2">{r.description}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {!r.is_open && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                      Closed
                    </span>
                  )}
                  {r.injection_detected && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                      <ShieldAlert className="w-3 h-3" /> Injection sanitized
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-stone-100 flex items-center justify-between text-[11px] text-stone-500">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> ~{r.eta_minutes} min ({r.distance_km} km)
                </span>
                {r.min_safe_price && (
                  <span className="font-semibold text-stone-800">from ₹{r.min_safe_price}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
