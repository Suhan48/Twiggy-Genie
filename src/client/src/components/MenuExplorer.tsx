import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Flame,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { api } from '../api';
import { CUISINE_VISUALS, formatEtaRange, getCuisineVisual } from '../cuisineMeta';
import type { Dish, Restaurant, SuggestionsPayload, UserProfile } from '../types';

const CUISINE_LIST = [
  'All',
  'Biryani',
  'South Indian',
  'North Indian',
  'Chinese',
  'Street Food',
  'Desserts',
  'Healthy',
  'Seafood',
];

interface Props {
  user: UserProfile;
  suggestions: SuggestionsPayload | null;
  onCartChange: () => Promise<void>;
  onOpenGenie: (prompt?: string) => void;
}

export function MenuExplorer({ user, suggestions, onCartChange, onOpenGenie }: Props) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [sortFast, setSortFast] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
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
        veg_only: vegOnly || undefined,
        open_only: false,
        include_closed: true,
        limit: 40,
      });
      const sorted = [...res.restaurants];
      if (sortFast) {
        sorted.sort((a, b) => (a.is_open === b.is_open ? a.eta_minutes - b.eta_minutes : a.is_open ? -1 : 1));
      }
      setRestaurants(sorted);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadList();
  }, [user.city, cuisine, vegOnly, sortFast]);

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
      setFeedback({ kind: 'ok', text: `${dish.name} added to your cart.` });
    } catch (e) {
      setFeedback({ kind: 'err', text: e instanceof Error ? e.message : 'Could not add this item' });
    }
  }

  if (selected) {
    const r = selected.restaurant;
    const vis = getCuisineVisual(r.cuisine);

    return (
      <div className="h-full overflow-y-auto thin-scroll bg-white">
        <div className="max-w-4xl mx-auto px-4 md:px-6 py-5 space-y-5">
          <button
            type="button"
            onClick={() => { setSelected(null); setFeedback(null); }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#686b78] hover:text-[#02060c] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Back to restaurants
          </button>

          {/* Swiggy-style restaurant header card */}
          <div className="rounded-3xl bg-gradient-to-b from-white to-stone-50 border border-stone-200 p-5 shadow-md shadow-stone-900/5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">{vis.emoji}</span>
                  <h1 className="font-display text-2xl font-extrabold text-[#02060c]">{r.name}</h1>
                  {!r.is_open && (
                    <span className="px-2 py-0.5 rounded-full bg-stone-200 text-stone-700 text-[11px] font-bold">
                      Closed
                    </span>
                  )}
                </div>
                <p className="text-xs font-medium text-[#fc8019] underline decoration-orange-200 underline-offset-2">
                  {r.cuisine}
                </p>
                <p className="text-xs text-[#686b78]">
                  {r.city} · {r.distance_km} km away · Open {r.open_hours}
                </p>
              </div>
              <div className="text-right space-y-1">
                <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1ba672] text-white text-xs font-bold shadow-xs">
                  <Star className="w-3.5 h-3.5 fill-white" /> {r.rating}
                </div>
                <p className="text-xs font-bold text-[#282c3f]">{formatEtaRange(r.eta_minutes)}</p>
              </div>
            </div>
            <p className="mt-3 pt-3 border-t border-stone-200/70 text-xs text-[#686b78]">{r.description}</p>
          </div>

          {feedback && (
            <div
              className={`rounded-xl px-4 py-2.5 text-xs font-semibold border ${
                feedback.kind === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Swiggy vertical dish rows */}
          <div>
            <h2 className="font-display font-extrabold text-base text-[#02060c] mb-3">
              Recommended ({selected.dishes.length})
            </h2>
            <div className="divide-y divide-stone-200/80 border-t border-stone-200/80">
              {selected.dishes.map((d) => (
                <div key={d.id} className="py-5 flex items-center justify-between gap-4">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-3.5 h-3.5 rounded-sm border-[1.5px] shrink-0 flex items-center justify-center ${
                          d.veg_type === 'veg' ? 'border-[#1ba672]' : d.veg_type === 'egg' ? 'border-amber-500' : 'border-rose-600'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            d.veg_type === 'veg' ? 'bg-[#1ba672]' : d.veg_type === 'egg' ? 'bg-amber-500' : 'bg-rose-600'
                          }`}
                        />
                      </span>
                      {d.jain_friendly && (
                        <span className="text-[10px] font-bold text-[#1ba672] bg-emerald-50 px-1.5 py-0.5 rounded">
                          Jain
                        </span>
                      )}
                      {d.spice_level >= 4 && (
                        <span className="text-[10px] font-bold text-orange-600 inline-flex items-center gap-0.5">
                          <Flame className="w-3 h-3" /> Spicy
                        </span>
                      )}
                    </div>

                    <h3 className="font-display font-bold text-[15px] text-[#02060c]">{d.name}</h3>
                    <p className="font-bold text-sm text-[#282c3f]">₹{d.price}</p>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#686b78] pt-0.5">
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[#1ba672]">
                        <Star className="w-3 h-3 fill-[#1ba672]" /> {d.rating}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="w-3 h-3" /> {formatEtaRange(d.eta_minutes)}
                      </span>
                      {d.allergens.length > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-stone-500">Contains: {d.allergens.map((a) => a.replace('_', ' ')).join(', ')}</span>
                        </>
                      )}
                    </div>

                    {!d.safe_for_user && (
                      <p className="text-[11px] font-semibold text-rose-600 pt-0.5">
                        {d.safety_issues[0]}
                      </p>
                    )}
                  </div>

                  {/* Swiggy-style food thumbnail + floating ADD button */}
                  <div className="relative shrink-0 w-28 flex flex-col items-center">
                    <div className={`w-28 h-24 rounded-2xl bg-gradient-to-br ${vis.gradient} flex items-center justify-center shadow-sm`}>
                      <span className="text-4xl drop-shadow">{vis.emoji}</span>
                    </div>
                    <button
                      type="button"
                      disabled={!r.is_open || !d.safe_for_user}
                      onClick={() => addDish(d)}
                      className={`-mt-4 w-24 py-1.5 rounded-xl text-xs font-extrabold uppercase tracking-wide shadow-md border transition cursor-pointer ${
                        !r.is_open || !d.safe_for_user
                          ? 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed'
                          : 'bg-white text-[#1ba672] border-stone-200 hover:bg-emerald-50'
                      }`}
                    >
                      {!r.is_open ? 'Closed' : !d.safe_for_user ? 'Avoid' : 'ADD'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto thin-scroll bg-white">
      <div className="max-w-6xl mx-auto px-4 md:px-6 py-6 space-y-8">
        {/* Swiggy-style wide search bar + Genie shortcut */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-[#686b78] absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadList()}
              placeholder={`Search for restaurants, biryani, dosa in ${user.city}…`}
              className="w-full rounded-2xl border border-stone-200 bg-[#f4f5f7] focus:bg-white pl-11 pr-24 py-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#fc8019]/25 focus:border-[#fc8019]"
            />
            <button
              type="button"
              onClick={loadList}
              className="absolute right-2 top-1/2 -translate-y-1/2 px-3.5 py-1.5 rounded-xl bg-[#fc8019] text-white text-xs font-bold cursor-pointer hover:bg-[#e56f0f]"
            >
              Search
            </button>
          </div>
          <button
            type="button"
            onClick={() => onOpenGenie()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#02060c] hover:bg-stone-800 text-white text-xs font-bold shadow-sm cursor-pointer shrink-0"
          >
            <Sparkles className="w-4 h-4 text-[#fc8019]" /> Ask Genie to order
          </button>
        </div>

        {/* Swiggy "What's on your mind?" circular cuisine carousel */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-xl font-extrabold text-[#02060c]">
              {user.name.split(' ')[0]}, what&apos;s on your mind?
            </h2>
            {suggestions?.weather && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-[#686b78]">
                {suggestions.weather.tempC}°C · {suggestions.weather.condition} in {user.city}
              </span>
            )}
          </div>
          <div className="flex gap-4 overflow-x-auto no-scrollbar pb-2">
            {CUISINE_LIST.filter((c) => c !== 'All').map((c) => {
              const vis = CUISINE_VISUALS[c];
              const active = cuisine === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCuisine(active ? 'All' : c)}
                  className="flex flex-col items-center gap-2 shrink-0 group cursor-pointer"
                >
                  <div
                    className={`w-20 h-20 rounded-full bg-gradient-to-br ${vis.gradient} flex items-center justify-center shadow-sm transition-transform group-hover:scale-105 ${
                      active ? 'ring-4 ring-[#fc8019] ring-offset-2' : ''
                    }`}
                  >
                    <span className="text-3xl drop-shadow">{vis.emoji}</span>
                  </div>
                  <span className={`text-xs font-bold ${active ? 'text-[#fc8019]' : 'text-[#282c3f]'}`}>
                    {c}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Order Again / Usual Banner */}
        {suggestions && suggestions.usual.length > 0 && (
          <section className="rounded-3xl bg-gradient-to-r from-[#fff4ea] to-orange-50 border border-orange-200/70 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#fc8019]">Order it again</p>
              <p className="font-display font-bold text-base text-[#02060c]">
                {suggestions.usual[0].dish_name} from {suggestions.usual[0].restaurant_name}
              </p>
              <p className="text-xs text-[#686b78]">₹{suggestions.usual[0].last_price} · Ready in ~25 mins</p>
            </div>
            <button
              type="button"
              onClick={() => onOpenGenie('Order my usual')}
              className="px-4 py-2 rounded-xl bg-[#fc8019] hover:bg-[#e56f0f] text-white text-xs font-bold cursor-pointer"
            >
              Reorder now
            </button>
          </section>
        )}

        {/* Filter pills row (Swiggy style) */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-extrabold text-[#02060c]">
              Top restaurants in {user.city}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setVegOnly((v) => !v)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                  vegOnly ? 'bg-emerald-50 border-[#1ba672] text-[#1ba672]' : 'bg-white border-stone-200 text-[#282c3f]'
                }`}
              >
                Pure Veg
              </button>
              <button
                type="button"
                onClick={() => setSortFast((v) => !v)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                  sortFast ? 'bg-[#fff4ea] border-[#fc8019] text-[#fc8019]' : 'bg-white border-stone-200 text-[#282c3f]'
                }`}
              >
                Fast Delivery
              </button>
              <input
                type="number"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                onBlur={loadList}
                placeholder="Max ₹"
                className="w-20 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                value={maxEta}
                onChange={(e) => setMaxEta(e.target.value)}
                onBlur={loadList}
                placeholder="Max min"
                className="w-24 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs"
              />
              {cuisine !== 'All' && (
                <button
                  type="button"
                  onClick={() => setCuisine('All')}
                  className="px-3 py-1.5 rounded-full text-xs font-bold bg-stone-900 text-white cursor-pointer"
                >
                  {cuisine} ×
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="space-y-2.5 animate-pulse">
                  <div className="h-40 rounded-2xl bg-stone-200" />
                  <div className="h-4 w-3/4 bg-stone-200 rounded" />
                  <div className="h-3 w-1/2 bg-stone-100 rounded" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {restaurants.map((r) => {
                const vis = getCuisineVisual(r.cuisine);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => openRestaurant(r.id)}
                    className={`text-left group cursor-pointer transition-transform hover:scale-[0.98] ${
                      r.is_open ? '' : 'grayscale opacity-70'
                    }`}
                  >
                    {/* Appetizing Swiggy-style rounded hero card */}
                    <div className={`relative h-40 rounded-2xl bg-gradient-to-br ${vis.gradient} overflow-hidden shadow-sm flex items-center justify-center`}>
                      <span className="text-6xl drop-shadow-md transition-transform duration-300 group-hover:scale-110">
                        {vis.emoji}
                      </span>
                      <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
                      <span className="absolute left-3 bottom-2.5 text-white font-display font-extrabold text-sm tracking-tight uppercase drop-shadow">
                        {!r.is_open
                          ? 'Currently closed'
                          : r.min_safe_price
                            ? `ITEMS AT ₹${r.min_safe_price}`
                            : vis.tagline}
                      </span>
                    </div>

                    <div className="mt-2.5 px-0.5 space-y-0.5">
                      <h3 className="font-display font-bold text-[15px] text-[#02060c] truncate">{r.name}</h3>
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#282c3f]">
                        <span className="w-4 h-4 rounded-full bg-[#1ba672] text-white inline-flex items-center justify-center">
                          <Star className="w-2.5 h-2.5 fill-white" />
                        </span>
                        <span>{r.rating}</span>
                        <span>•</span>
                        <span>{formatEtaRange(r.eta_minutes)}</span>
                      </div>
                      <p className="text-xs text-[#686b78] truncate">{r.cuisine}</p>
                      <p className="text-xs text-[#686b78] truncate">
                        {r.city} · {r.distance_km} km
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
