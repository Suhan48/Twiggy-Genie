import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Flame,
  Plus,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { api } from '../api';
import { formatEtaRange, getCuisinePhoto, getDishPhoto } from '../foodPhotos';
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
      setFeedback({ kind: 'ok', text: `${dish.name} added to your bag.` });
    } catch (e) {
      setFeedback({ kind: 'err', text: e instanceof Error ? e.message : 'Could not add this item' });
    }
  }

  if (selected) {
    const r = selected.restaurant;

    return (
      <div className="h-full overflow-y-auto thin-scroll bg-[#f7f5f0]">
        <div className="max-w-4xl mx-auto px-5 py-6 space-y-5">
          <button
            type="button"
            onClick={() => { setSelected(null); setFeedback(null); }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5c635e] hover:text-[#17211c] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Back to kitchens
          </button>

          {/* Hero restaurant banner with real food photo */}
          <div className="rounded-3xl overflow-hidden bg-white border border-[#e4ded2] shadow-sm">
            <div className="relative h-48 md:h-56 overflow-hidden">
              <img
                src={getCuisinePhoto(r.cuisine)}
                alt={r.name}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#17211c]/85 via-[#17211c]/30 to-transparent" />
              <div className="absolute bottom-4 left-5 right-5 flex flex-wrap items-end justify-between gap-3 text-white">
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="font-display text-2xl md:text-3xl font-semibold">{r.name}</h1>
                    {!r.is_open && (
                      <span className="px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur text-white text-[11px] font-semibold">
                        Closed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-stone-200 mt-1">
                    {r.cuisine} · {r.city} · {r.distance_km} km · Open {r.open_hours}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#2b6a4b] text-white text-xs font-semibold">
                    <Star className="w-3.5 h-3.5 fill-white" /> {r.rating}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-white/20 backdrop-blur text-white text-xs font-medium">
                    {formatEtaRange(r.eta_minutes)}
                  </span>
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#5c635e]">
              <span>{r.description}</span>
              <span className="font-medium text-[#2b6a4b]">
                {selected.safe_dishes} of {selected.total_dishes} dishes match your profile
              </span>
            </div>
          </div>

          {feedback && (
            <div
              className={`rounded-2xl px-4 py-2.5 text-xs font-semibold border ${
                feedback.kind === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-[#2b6a4b]'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Dishes with real photography thumbnails */}
          <div className="space-y-3">
            <h2 className="font-display font-semibold text-xl text-[#17211c]">
              Menu ({selected.dishes.length})
            </h2>
            <div className="grid sm:grid-cols-2 gap-4">
              {selected.dishes.map((d) => (
                <article
                  key={d.id}
                  className={`rounded-2xl bg-white border p-3.5 flex gap-3.5 transition ${
                    d.safe_for_user ? 'border-[#e4ded2] hover:shadow-sm' : 'border-rose-200/70 bg-rose-50/20 opacity-85'
                  }`}
                >
                  <img
                    src={getDishPhoto(d.name, r.cuisine)}
                    alt={d.name}
                    className="w-24 h-24 rounded-xl object-cover shrink-0 border border-[#e4ded2]"
                  />
                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-3 h-3 rounded-xs border shrink-0 flex items-center justify-center ${
                            d.veg_type === 'veg' ? 'border-[#2b6a4b]' : d.veg_type === 'egg' ? 'border-amber-600' : 'border-rose-600'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              d.veg_type === 'veg' ? 'bg-[#2b6a4b]' : d.veg_type === 'egg' ? 'bg-amber-600' : 'bg-rose-600'
                            }`}
                          />
                        </span>
                        {d.jain_friendly && (
                          <span className="text-[10px] font-semibold text-[#2b6a4b] bg-[#e6efe9] px-1.5 py-0.5 rounded">
                            Jain
                          </span>
                        )}
                        {d.spice_level >= 4 && (
                          <span className="text-[10px] font-semibold text-[#c4542d] inline-flex items-center gap-0.5">
                            <Flame className="w-2.5 h-2.5" /> Spicy
                          </span>
                        )}
                      </div>
                      <h3 className="font-semibold text-sm text-[#17211c] leading-snug line-clamp-1">{d.name}</h3>
                      <p className="text-[11px] text-[#64695f] flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-0.5 text-[#2b6a4b] font-semibold">
                          <Star className="w-3 h-3 fill-[#2b6a4b]" /> {d.rating}
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Clock className="w-3 h-3" /> {formatEtaRange(d.eta_minutes)}
                        </span>
                      </p>
                      {d.allergens.length > 0 && (
                        <p className="text-[10.5px] text-[#7a7f78] truncate">
                          Contains: {d.allergens.map((a) => a.replace('_', ' ')).join(', ')}
                        </p>
                      )}
                      {!d.safe_for_user && (
                        <p className="text-[10.5px] font-medium text-rose-700 line-clamp-1">
                          {d.safety_issues[0]}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <span className="font-bold text-sm text-[#17211c]">₹{d.price}</span>
                      <button
                        type="button"
                        disabled={!r.is_open || !d.safe_for_user}
                        onClick={() => addDish(d)}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                          !r.is_open || !d.safe_for_user
                            ? 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed'
                            : 'bg-white text-[#17211c] border-[#17211c] hover:bg-[#17211c] hover:text-white'
                        }`}
                      >
                        <Plus className="w-3 h-3" />
                        {!r.is_open ? 'Closed' : !d.safe_for_user ? 'Excluded' : 'Add'}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto thin-scroll bg-[#f7f5f0]">
      <div className="max-w-6xl mx-auto px-5 py-6 space-y-7">
        {/* Search + Genie bar */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-[#64695f] absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadList()}
              placeholder={`Search dishes or kitchens in ${user.city}…`}
              className="w-full rounded-full border border-[#ddd5c7] bg-white pl-11 pr-24 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#c4542d]/25 focus:border-[#c4542d]"
            />
            <button
              type="button"
              onClick={loadList}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-4 py-1.5 rounded-full bg-[#17211c] text-white text-xs font-semibold cursor-pointer"
            >
              Search
            </button>
          </div>
          <button
            type="button"
            onClick={() => onOpenGenie()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#c4542d] hover:bg-[#a64321] text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            <Sparkles className="w-4 h-4" /> Ask Genie instead
          </button>
        </div>

        {/* Real-photo cuisine strip */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-[#17211c]">
              Explore by cuisine
            </h2>
            {suggestions?.weather && (
              <span className="hidden sm:inline text-xs text-[#64695f]">
                {suggestions.weather.tempC}°C · {suggestions.weather.condition} in {user.city}
              </span>
            )}
          </div>
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-1">
            {CUISINE_LIST.filter((c) => c !== 'All').map((c) => {
              const active = cuisine === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCuisine(active ? 'All' : c)}
                  className="flex flex-col items-center gap-2 shrink-0 group cursor-pointer"
                >
                  <div
                    className={`w-20 h-20 rounded-2xl overflow-hidden border transition ${
                      active
                        ? 'ring-2 ring-[#c4542d] ring-offset-2 ring-offset-[#f7f5f0] border-[#c4542d]'
                        : 'border-[#e4ded2]'
                    }`}
                  >
                    <img
                      src={getCuisinePhoto(c)}
                      alt={c}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  </div>
                  <span className={`text-xs font-semibold ${active ? 'text-[#c4542d]' : 'text-[#26312c]'}`}>
                    {c}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Kitchen grid */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold text-[#17211c]">
              Kitchens in {user.city}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setVegOnly((v) => !v)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                  vegOnly ? 'bg-[#e6efe9] border-[#2b6a4b] text-[#2b6a4b]' : 'bg-white border-[#dfd9cc] text-[#26312c]'
                }`}
              >
                Vegetarian
              </button>
              <button
                type="button"
                onClick={() => setSortFast((v) => !v)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                  sortFast ? 'bg-[#f8ebe5] border-[#c4542d] text-[#c4542d]' : 'bg-white border-[#dfd9cc] text-[#26312c]'
                }`}
              >
                Fastest
              </button>
              <input
                type="number"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                onBlur={loadList}
                placeholder="Max ₹"
                className="w-24 rounded-full border border-[#dfd9cc] bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                value={maxEta}
                onChange={(e) => setMaxEta(e.target.value)}
                onBlur={loadList}
                placeholder="Max min"
                className="w-24 rounded-full border border-[#dfd9cc] bg-white px-3 py-1.5 text-xs"
              />
              {cuisine !== 'All' && (
                <button
                  type="button"
                  onClick={() => setCuisine('All')}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold bg-[#17211c] text-white cursor-pointer"
                >
                  {cuisine} ×
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="rounded-2xl bg-white border border-[#e4ded2] overflow-hidden animate-pulse">
                  <div className="h-44 bg-[#efeae0]" />
                  <div className="p-4 space-y-2">
                    <div className="h-4 w-2/3 bg-[#efeae0] rounded" />
                    <div className="h-3 w-1/2 bg-[#f5f1e9] rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {restaurants.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => openRestaurant(r.id)}
                  className={`text-left group rounded-2xl bg-white border border-[#e4ded2] overflow-hidden hover:shadow-md transition cursor-pointer flex flex-col ${
                    r.is_open ? '' : 'grayscale opacity-70'
                  }`}
                >
                  <div className="relative h-44 overflow-hidden bg-[#efeae0]">
                    <img
                      src={getCuisinePhoto(r.cuisine)}
                      alt={r.name}
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#17211c]/65 via-transparent to-transparent" />
                    <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-white text-xs font-semibold">
                      <span>{r.is_open ? formatEtaRange(r.eta_minutes) : 'Currently closed'}</span>
                      {r.min_safe_price && r.is_open && (
                        <span className="px-2 py-0.5 rounded-full bg-white/20 backdrop-blur text-[11px]">
                          from ₹{r.min_safe_price}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-4 space-y-1 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display font-semibold text-base text-[#17211c] truncate">
                        {r.name}
                      </h3>
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#e6efe9] text-[#2b6a4b] text-[11px] font-bold shrink-0">
                        <Star className="w-3 h-3 fill-[#2b6a4b]" /> {r.rating}
                      </span>
                    </div>
                    <p className="text-xs text-[#64695f]">
                      {r.cuisine} · {r.distance_km} km away
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
