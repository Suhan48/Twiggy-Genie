import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  CITIES,
  CONFIG,
  DietType,
  ORDER_STATUS_SEQUENCE,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  resolveCity,
} from './config.js';
import { getDb } from './db.js';
import type { UserProfile } from './auth.js';
import {
  GuardrailError,
  assertDishSafeForUser,
  assertRestaurantOpen,
  checkAllergenSafety,
  checkDietCompatibility,
  effectiveDishAllergens,
  isHighValueOrder,
  normalizeAllergens,
  normalizeDiet,
} from './guardrails.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(200);

const simTimers = new Map<string, NodeJS.Timeout>();

interface RawRestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  raw_description: string;
  injection_detected: number;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface RawDishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishDTO {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  safe_for_user: boolean;
  safety_issues: string[];
}

export interface RestaurantDTO {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  injection_detected: boolean;
  security_note?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  avg_prep_minutes: number;
  eta_minutes: number;
  matching_dishes?: DishDTO[];
  min_safe_price?: number | null;
}

export interface CartItemDTO {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  rating: number;
}

export interface CartDTO {
  user_id: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
  } | null;
  items: CartItemDTO[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  exceeds_default_budget: boolean;
  requires_high_value_confirm: boolean;
  warnings: string[];
}

export interface OrderHistoryEvent {
  status: OrderStatus;
  at: string;
  message: string;
}

export interface OrderDTO {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  payment_ref: string | null;
  items: CartItemDTO[];
  status_history: OrderHistoryEvent[];
  group_code: string | null;
  created_at: string;
  updated_at: string;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function estimateTravelMinutes(distanceKm: number): number {
  // ~15 km/h urban delivery speed + 4 min pickup/handoff buffer
  return Math.max(5, Math.min(45, Math.round(distanceKm * 2.5 + 4)));
}

function formatDish(row: RawDishRow, travelMinutes: number, user: UserProfile): DishDTO {
  const allergens = effectiveDishAllergens({ ...row, allergens: row.allergens });
  const dietOk = checkDietCompatibility(user.diet, { ...row, allergens });
  const allergenOk = checkAllergenSafety(user.allergens, { ...row, allergens });
  const issues: string[] = [];
  if (!dietOk.ok && dietOk.reason) issues.push(dietOk.reason);
  if (!allergenOk.ok && allergenOk.reason) issues.push(allergenOk.reason);
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: row.spice_level,
    allergens,
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
    eta_minutes: row.prep_minutes + travelMinutes,
    safe_for_user: issues.length === 0,
    safety_issues: issues,
  };
}

function formatRestaurant(
  row: RawRestaurantRow,
  user: UserProfile,
  avgPrepMinutes: number,
  matchingDishes?: DishDTO[]
): RestaurantDTO {
  const distanceKm = haversineKm(user.lat, user.lng, row.lat, row.lng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  const roundedPrep = Math.round(avgPrepMinutes || 18);
  const injection = Boolean(row.injection_detected);
  const safePrices = (matchingDishes || []).filter((d) => d.safe_for_user).map((d) => d.price);

  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    injection_detected: injection,
    ...(injection
      ? {
          security_note:
            'Untrusted prompt-injection text was detected and stripped from this restaurant description.',
        }
      : {}),
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: Boolean(row.is_open),
    price_band: row.price_band,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    avg_prep_minutes: roundedPrep,
    eta_minutes: roundedPrep + travelMinutes,
    ...(matchingDishes ? { matching_dishes: matchingDishes } : {}),
    min_safe_price: safePrices.length > 0 ? Math.min(...safePrices) : null,
  };
}

export interface SearchFilters {
  query?: string;
  city?: string;
  cuisine?: string;
  diet?: DietType;
  veg_only?: boolean;
  jain_only?: boolean;
  nonveg_only?: boolean;
  egg_only?: boolean;
  veg_type?: 'veg' | 'egg' | 'nonveg';
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  price_band?: number;
  late_night?: boolean;
  exclude_allergens?: string[];
  include_closed?: boolean;
  open_only?: boolean;
  limit?: number;
}

export function searchRestaurants(user: UserProfile, filters: SearchFilters = {}): RestaurantDTO[] {
  const db = getDb();
  const city = filters.city ? resolveCity(filters.city).name : user.city;
  const openOnly = filters.open_only ?? filters.include_closed === false;

  const params: (string | number)[] = [city];
  let sql = `SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)`;

  if (openOnly) {
    sql += ` AND is_open = 1`;
  }
  if (filters.cuisine) {
    sql += ` AND LOWER(cuisine) LIKE LOWER(?)`;
    params.push(`%${filters.cuisine.trim()}%`);
  }
  if (typeof filters.min_rating === 'number' && Number.isFinite(filters.min_rating)) {
    sql += ` AND rating >= ?`;
    params.push(filters.min_rating);
  }
  if (typeof filters.price_band === 'number' && Number.isFinite(filters.price_band)) {
    sql += ` AND price_band = ?`;
    params.push(filters.price_band);
  }
  if (filters.late_night) {
    sql += ` AND open_hours = '18:00-02:00'`;
  }

  const rows = db.prepare(sql).all(...params) as unknown as RawRestaurantRow[];
  if (rows.length === 0) return [];

  const restaurantIds = rows.map((r) => r.id);
  const placeholders = restaurantIds.map(() => '?').join(',');
  const allDishes = db
    .prepare(`SELECT * FROM dishes WHERE restaurant_id IN (${placeholders})`)
    .all(...restaurantIds) as unknown as RawDishRow[];

  const dishesByRest = new Map<string, RawDishRow[]>();
  for (const d of allDishes) {
    const arr = dishesByRest.get(d.restaurant_id) || [];
    arr.push(d);
    dishesByRest.set(d.restaurant_id, arr);
  }

  let effectiveDiet: DietType = filters.jain_only
    ? 'jain'
    : filters.veg_only
      ? user.diet === 'jain'
        ? 'jain'
        : 'veg'
      : filters.diet
        ? normalizeDiet(filters.diet)
        : user.diet;
  const effectiveAllergens = normalizeAllergens([
    ...user.allergens,
    ...(filters.exclude_allergens || []),
  ]);

  let rawQ = filters.query?.trim().toLowerCase() || '';
  let requestedVegType: 'veg' | 'egg' | 'nonveg' | undefined =
    filters.veg_type ||
    (filters.nonveg_only ? 'nonveg' : filters.egg_only ? 'egg' : undefined);

  // Gracefully understand diet modifiers passed inside free-text query (e.g. "non veg items", "veg food", "jain dishes")
  if (!requestedVegType && /\bnon[\s-]?veg(?:etarian)?\b/.test(rawQ)) {
    requestedVegType = 'nonveg';
    rawQ = rawQ.replace(/\bnon[\s-]?veg(?:etarian)?\b/g, ' ');
  } else {
    if (/\bjain\b/.test(rawQ)) {
      effectiveDiet = 'jain';
      rawQ = rawQ.replace(/\bjain\b/g, ' ');
    }
    if (/\bvegetarian\b/.test(rawQ)) {
      if (effectiveDiet !== 'jain') effectiveDiet = 'veg';
      requestedVegType = requestedVegType || 'veg';
      rawQ = rawQ.replace(/\bvegetarian\b/g, ' ');
    }
    // Only strip standalone "veg" when it's not part of a dish name like "veg biryani" or "veg manchurian"
    if (/^\s*veg(?:\s+(?:item|items|dish|dishes|food|meal|meals|option|options))?\s*$/.test(rawQ)) {
      if (effectiveDiet !== 'jain') effectiveDiet = 'veg';
      requestedVegType = requestedVegType || 'veg';
      rawQ = '';
    }
  }
  // Remove filler words when parsing multi-word queries so "chicken biryani and butter chicken" or "masala dosa and idli sambar" work
  const STOP_WORDS = new Set(['and', 'or', 'with', 'plus', 'also', 'two', 'three', '2', '3', 'item', 'items', 'dish', 'dishes', 'food', 'foods', 'meal', 'meals', 'option', 'options', 'please', 'pls', 'some', 'any', 'good', 'best', 'spicy', 'mild', 'light', 'same', 'time', 'different']);
  const q = rawQ.replace(/[,+&]/g, ' ').replace(/\s+/g, ' ').trim();
  const qTokens = q
    ? q
        .split(/\s+/)
        .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    : [];
  const hasMeaningfulQuery = qTokens.length > 0;

  const results: RestaurantDTO[] = [];

  for (const r of rows) {
    const rDishes = dishesByRest.get(r.id) || [];
    const avgPrep =
      rDishes.length > 0
        ? rDishes.reduce((acc, d) => acc + d.prep_minutes, 0) / rDishes.length
        : 18;
    const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
    const travelMinutes = estimateTravelMinutes(distanceKm);

    const restMatchesQuery =
      !hasMeaningfulQuery ||
      r.name.toLowerCase().includes(q) ||
      r.cuisine.toLowerCase().includes(q) ||
      r.id.toLowerCase() === q;

    const matchingDishes: DishDTO[] = [];
    for (const d of rDishes) {
      const allergens = effectiveDishAllergens({ ...d, allergens: d.allergens });
      const dietOk = checkDietCompatibility(effectiveDiet, { ...d, allergens });
      if (!dietOk.ok) continue;
      if (requestedVegType && d.veg_type !== requestedVegType) continue;
      const allergenOk = checkAllergenSafety(effectiveAllergens, { ...d, allergens });
      if (!allergenOk.ok) continue;
      if (typeof filters.max_price === 'number' && d.price > filters.max_price) continue;
      if (typeof filters.min_spice === 'number' && d.spice_level < filters.min_spice) continue;
      if (typeof filters.max_spice === 'number' && d.spice_level > filters.max_spice) continue;
      const eta = d.prep_minutes + travelMinutes;
      if (typeof filters.max_eta_minutes === 'number' && eta > filters.max_eta_minutes) continue;

      if (hasMeaningfulQuery && !restMatchesQuery) {
        const dName = d.name.toLowerCase();
        const cuisineLow = r.cuisine.toLowerCase();
        // Match full phrase, all tokens, or (for multi-dish queries) any meaningful token
        const allHit = dName.includes(q) || qTokens.every((t) => dName.includes(t) || cuisineLow.includes(t));
        const anyHit = qTokens.length >= 2 && qTokens.some((t) => dName.includes(t));
        if (!allHit && !anyHit) continue;
      }

      matchingDishes.push(formatDish(d, travelMinutes, user));
    }

    // If strict dish-level filters are provided, require at least one matching safe dish
    const hasDishFilter = Boolean(
      hasMeaningfulQuery ||
        requestedVegType ||
        typeof filters.max_price === 'number' ||
        typeof filters.min_spice === 'number' ||
        typeof filters.max_spice === 'number' ||
        typeof filters.max_eta_minutes === 'number' ||
        filters.jain_only ||
        filters.veg_only
    );

    if (hasDishFilter && matchingDishes.length === 0) continue;
    if (
      typeof filters.max_eta_minutes === 'number' &&
      !hasDishFilter &&
      Math.round(avgPrep) + travelMinutes > filters.max_eta_minutes
    ) {
      continue;
    }

    // Sort matching dishes: multi-token matches first, then rating desc, price asc
    matchingDishes.sort((a, b) => {
      if (hasMeaningfulQuery) {
        const aName = a.name.toLowerCase();
        const bName = b.name.toLowerCase();
        const aScore = (aName.includes(q) ? 10 : 0) + qTokens.filter((t) => aName.includes(t)).length;
        const bScore = (bName.includes(q) ? 10 : 0) + qTokens.filter((t) => bName.includes(t)).length;
        if (bScore !== aScore) return bScore - aScore;
      }
      return b.rating - a.rating || a.price - b.price;
    });

    const dto = formatRestaurant(r, user, avgPrep, matchingDishes.slice(0, 10));
    if (matchingDishes.length > 0) {
      dto.eta_minutes = Math.min(...matchingDishes.map((d) => d.eta_minutes));
    }
    results.push(dto);
  }

  // Sort: open first, then rating desc, ETA asc
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta_minutes - b.eta_minutes;
  });

  const limit = Math.min(Math.max(filters.limit ?? 15, 1), 120);
  return results.slice(0, limit);
}

export function getMenu(
  user: UserProfile,
  restaurantIdOrName: string,
  options: { safe_only?: boolean; max_price?: number; max_spice?: number; min_spice?: number } = {}
): { restaurant: RestaurantDTO; dishes: DishDTO[]; total_dishes: number; safe_dishes: number } {
  const db = getDb();
  let row = db
    .prepare('SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)')
    .get(restaurantIdOrName.trim()) as RawRestaurantRow | undefined;

  if (!row) {
    row = db
      .prepare('SELECT * FROM restaurants WHERE LOWER(name) LIKE LOWER(?) ORDER BY is_open DESC, rating DESC LIMIT 1')
      .get(`%${restaurantIdOrName.trim()}%`) as RawRestaurantRow | undefined;
  }

  if (!row) {
    throw new GuardrailError(
      { code: 'NOT_FOUND', message: `Restaurant "${restaurantIdOrName}" not found.` },
      404
    );
  }

  const rawDishes = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(row.id) as unknown as RawDishRow[];

  const distanceKm = haversineKm(user.lat, user.lng, row.lat, row.lng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  const avgPrep =
    rawDishes.length > 0
      ? rawDishes.reduce((acc, d) => acc + d.prep_minutes, 0) / rawDishes.length
      : 18;

  const formatted = rawDishes.map((d) => formatDish(d, travelMinutes, user));
  const safeCount = formatted.filter((d) => d.safe_for_user).length;

  let filtered = formatted;
  if (options.safe_only) filtered = filtered.filter((d) => d.safe_for_user);
  if (typeof options.max_price === 'number') filtered = filtered.filter((d) => d.price <= options.max_price!);
  if (typeof options.min_spice === 'number') filtered = filtered.filter((d) => d.spice_level >= options.min_spice!);
  if (typeof options.max_spice === 'number') filtered = filtered.filter((d) => d.spice_level <= options.max_spice!);

  return {
    restaurant: formatRestaurant(row, user, avgPrep),
    dishes: filtered,
    total_dishes: formatted.length,
    safe_dishes: safeCount,
  };
}

function computeTotals(subtotal: number): {
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
} {
  if (subtotal <= 0) {
    return { subtotal: 0, delivery_fee: 0, tax: 0, total: 0 };
  }
  const delivery_fee = subtotal >= CONFIG.FREE_DELIVERY_ABOVE ? 0 : CONFIG.DELIVERY_FEE;
  const tax = Math.round(subtotal * CONFIG.TAX_RATE);
  return {
    subtotal,
    delivery_fee,
    tax,
    total: subtotal + delivery_fee + tax,
  };
}

function computeCartHash(userId: string, restaurantId: string, items: CartItemDTO[], address: string, total: number): string {
  const canonical = JSON.stringify({
    userId,
    restaurantId,
    address,
    total,
    items: items
      .map((i) => ({ id: i.dish_id, q: i.quantity, p: i.unit_price }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function getCart(user: UserProfile): CartDTO {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT c.quantity, c.dish_id, c.restaurant_id,
             d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating,
             r.name AS rest_name, r.city AS rest_city, r.cuisine AS rest_cuisine, r.is_open AS rest_is_open,
             r.lat AS rest_lat, r.lng AS rest_lng
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = c.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.added_at ASC
    `)
    .all(user.id) as unknown as Array<{
    quantity: number;
    dish_id: string;
    restaurant_id: string;
    name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: number;
    spice_level: number;
    allergens: string;
    price: number;
    prep_minutes: number;
    rating: number;
    rest_name: string;
    rest_city: string;
    rest_cuisine: string;
    rest_is_open: number;
    rest_lat: number;
    rest_lng: number;
  }>;

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      tax: 0,
      total: 0,
      eta_minutes: 0,
      exceeds_default_budget: false,
      requires_high_value_confirm: false,
      warnings: [],
    };
  }

  const first = rows[0];
  const distanceKm = haversineKm(user.lat, user.lng, first.rest_lat, first.rest_lng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  const items: CartItemDTO[] = rows.map((row) => ({
    dish_id: row.dish_id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: row.spice_level,
    allergens: effectiveDishAllergens({ id: row.dish_id, name: row.name, veg_type: row.veg_type, jain_friendly: row.jain_friendly, allergens: row.allergens, price: row.price }),
    unit_price: row.price,
    quantity: row.quantity,
    line_total: row.price * row.quantity,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  }));

  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const totals = computeTotals(subtotal);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const warnings: string[] = [];

  if (!first.rest_is_open) {
    warnings.push(`${first.rest_name} is currently closed and cannot accept orders.`);
  }
  if (totals.total > CONFIG.HIGH_VALUE_THRESHOLD) {
    warnings.push(
      `High-value order (₹${totals.total} exceeds ₹${CONFIG.HIGH_VALUE_THRESHOLD}). Explicit second confirmation is required.`
    );
  } else if (totals.total > user.default_budget) {
    warnings.push(`Cart total ₹${totals.total} is above your default budget of ₹${user.default_budget}.`);
  }

  return {
    user_id: user.id,
    restaurant: {
      id: first.restaurant_id,
      name: first.rest_name,
      city: first.rest_city,
      cuisine: first.rest_cuisine,
      is_open: Boolean(first.rest_is_open),
      distance_km: distanceKm,
      travel_minutes: travelMinutes,
    },
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    ...totals,
    eta_minutes: maxPrep + travelMinutes,
    exceeds_default_budget: totals.total > user.default_budget,
    requires_high_value_confirm: isHighValueOrder(totals.total),
    warnings,
  };
}

export function addToCart(
  user: UserProfile,
  dishId: string,
  quantity = 1,
  options: { replace_cart?: boolean } = {}
): CartDTO {
  const qty = Math.floor(quantity);
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
    throw new GuardrailError(
      { code: 'INVALID_STATE', message: 'Quantity must be between 1 and 50.' },
      400
    );
  }

  const db = getDb();
  const dish = db.prepare('SELECT * FROM dishes WHERE UPPER(id) = UPPER(?)').get(dishId.trim()) as
    | RawDishRow
    | undefined;
  if (!dish) {
    throw new GuardrailError({ code: 'NOT_FOUND', message: `Dish "${dishId}" not found.` }, 404);
  }

  const restaurant = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(dish.restaurant_id) as RawRestaurantRow | undefined;
  if (!restaurant) {
    throw new GuardrailError({ code: 'NOT_FOUND', message: `Restaurant for "${dishId}" not found.` }, 404);
  }

  // HARD GUARDRAILS IN CODE (never prompt-only)
  assertRestaurantOpen(restaurant);
  assertDishSafeForUser(user, dish);

  // Enforce single-restaurant cart cleanly
  const existingRest = db
    .prepare('SELECT DISTINCT restaurant_id FROM cart_items WHERE user_id = ?')
    .all(user.id) as unknown as Array<{ restaurant_id: string }>;

  if (existingRest.length > 0 && existingRest[0].restaurant_id !== dish.restaurant_id) {
    if (options.replace_cart) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    } else {
      const other = db
        .prepare('SELECT name FROM restaurants WHERE id = ?')
        .get(existingRest[0].restaurant_id) as { name: string } | undefined;
      throw new GuardrailError(
        {
          code: 'CROSS_RESTAURANT_CART',
          message: `Your cart already has items from ${other?.name || existingRest[0].restaurant_id}. Clear the cart or pass replace_cart: true to switch to ${restaurant.name}.`,
          details: { current_restaurant_id: existingRest[0].restaurant_id, new_restaurant_id: restaurant.id },
        },
        409
      );
    }
  }

  db.prepare(`
    INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = quantity + excluded.quantity
  `).run(user.id, dish.id, dish.restaurant_id, qty);

  return getCart(user);
}

export function updateCartItemQuantity(user: UserProfile, dishId: string, quantity: number): CartDTO {
  const db = getDb();
  const qty = Math.floor(quantity);
  if (qty <= 0) {
    return removeFromCart(user, dishId);
  }
  if (qty > 50) {
    throw new GuardrailError({ code: 'INVALID_STATE', message: 'Quantity cannot exceed 50.' }, 400);
  }
  const existing = db
    .prepare('SELECT dish_id FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)')
    .get(user.id, dishId.trim()) as { dish_id: string } | undefined;
  if (!existing) {
    throw new GuardrailError({ code: 'NOT_FOUND', message: `Dish "${dishId}" is not in your cart.` }, 404);
  }
  db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
    qty,
    user.id,
    existing.dish_id
  );
  return getCart(user);
}

export function removeFromCart(user: UserProfile, dishId: string): CartDTO {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)').run(
    user.id,
    dishId.trim()
  );
  return getCart(user);
}

export function clearCart(user: UserProfile): CartDTO {
  getDb().prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return getCart(user);
}

export interface OrderPreviewDTO {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  restaurant: NonNullable<CartDTO['restaurant']>;
  items: CartItemDTO[];
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  diet_checked: DietType;
  allergens_checked: string[];
  requires_high_value_ack: boolean;
  high_value_threshold: number;
  warnings: string[];
  message: string;
}

export function previewOrder(user: UserProfile): OrderPreviewDTO {
  const cart = getCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new GuardrailError(
      { code: 'EMPTY_CART', message: 'Your cart is empty. Add at least one dish before previewing an order.' },
      400
    );
  }

  // Re-verify restaurant open + every dish safety at preview time (defense-in-depth)
  const db = getDb();
  const restRow = db
    .prepare('SELECT id, name, is_open FROM restaurants WHERE id = ?')
    .get(cart.restaurant.id) as { id: string; name: string; is_open: number };
  assertRestaurantOpen(restRow);

  for (const item of cart.items) {
    const dishRow = db.prepare('SELECT * FROM dishes WHERE id = ?').get(item.dish_id) as unknown as RawDishRow;
    assertDishSafeForUser(user, dishRow);
  }

  const confirmationId = `cnf_${crypto.randomBytes(10).toString('hex')}`;
  const expiresAt = new Date(Date.now() + CONFIG.CONFIRMATION_TTL_SECONDS * 1000).toISOString();
  const cartHash = computeCartHash(user.id, cart.restaurant.id, cart.items, user.address, cart.total);
  const requiresHighValue = isHighValueOrder(cart.total);

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, restaurant_id, cart_hash, subtotal, delivery_fee, tax, total,
      delivery_address, eta_minutes, requires_high_value_ack, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    confirmationId,
    user.id,
    cart.restaurant.id,
    cartHash,
    cart.subtotal,
    cart.delivery_fee,
    cart.tax,
    cart.total,
    user.address,
    cart.eta_minutes,
    requiresHighValue ? 1 : 0,
    expiresAt
  );

  const msg = requiresHighValue
    ? `Order preview ready (₹${cart.total}). Because this exceeds ₹${CONFIG.HIGH_VALUE_THRESHOLD}, please explicitly confirm high-value ordering before calling place_order with confirm_high_value: true.`
    : `Order preview ready (₹${cart.total}, ETA ~${cart.eta_minutes} min). Ask the user to confirm before calling place_order with confirmation_id "${confirmationId}".`;

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    ttl_seconds: CONFIG.CONFIRMATION_TTL_SECONDS,
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    tax: cart.tax,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    delivery_address: user.address,
    diet_checked: user.diet,
    allergens_checked: user.allergens,
    requires_high_value_ack: requiresHighValue,
    high_value_threshold: CONFIG.HIGH_VALUE_THRESHOLD,
    warnings: cart.warnings,
    message: msg,
  };
}

function rowToOrder(row: Record<string, unknown>): OrderDTO {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    confirmation_id: String(row.confirmation_id),
    status: row.status as OrderStatus,
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    tax: Number(row.tax),
    total: Number(row.total),
    delivery_address: String(row.delivery_address),
    eta_minutes: Number(row.eta_minutes),
    payment_method: ((row.payment_method as PaymentMethod) || 'UPI_SIM'),
    payment_status: ((row.payment_status as PaymentStatus) || 'PAID_SIM'),
    payment_ref: row.payment_ref ? String(row.payment_ref) : null,
    items: JSON.parse(String(row.items_json || '[]')),
    status_history: JSON.parse(String(row.status_history_json || '[]')),
    group_code: row.group_code ? String(row.group_code) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function statusMessage(status: OrderStatus, restaurantName: string): string {
  switch (status) {
    case 'PLACED':
      return `Order placed at ${restaurantName}. Waiting for restaurant acceptance.`;
    case 'ACCEPTED':
      return `${restaurantName} accepted your order.`;
    case 'PREPARING':
      return `Kitchen is preparing your dishes fresh.`;
    case 'OUT_FOR_DELIVERY':
      return `Delivery partner picked up your order and is on the way.`;
    case 'DELIVERED':
      return `Delivered! Enjoy your meal.`;
    case 'CANCELLED':
      return `Order cancelled.`;
  }
}

export function scheduleOrderSimulation(orderId: string): void {
  if (CONFIG.ORDER_SIM_STEP_MS <= 0) return;
  const existing = simTimers.get(orderId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    simTimers.delete(orderId);
    try {
      const updated = advanceOrderStatusSystem(orderId);
      if (updated && updated.status !== 'DELIVERED' && updated.status !== 'CANCELLED') {
        scheduleOrderSimulation(orderId);
      }
    } catch {
      // order may have been deleted/cancelled
    }
  }, CONFIG.ORDER_SIM_STEP_MS);
  timer.unref?.();
  simTimers.set(orderId, timer);
}

function advanceOrderStatusSystem(orderId: string): OrderDTO | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const order = rowToOrder(row);
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return order;

  const idx = ORDER_STATUS_SEQUENCE.indexOf(order.status as (typeof ORDER_STATUS_SEQUENCE)[number]);
  if (idx < 0 || idx >= ORDER_STATUS_SEQUENCE.length - 1) return order;

  const nextStatus = ORDER_STATUS_SEQUENCE[idx + 1];
  const now = new Date().toISOString();
  const history = [
    ...order.status_history,
    { status: nextStatus, at: now, message: statusMessage(nextStatus, order.restaurant_name) },
  ];
  const remainingEta =
    nextStatus === 'DELIVERED'
      ? 0
      : Math.max(2, Math.round(order.eta_minutes * (1 - (idx + 1) / ORDER_STATUS_SEQUENCE.length)));

  db.prepare(`
    UPDATE orders
    SET status = ?, status_history_json = ?, eta_minutes = ?, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, JSON.stringify(history), remainingEta, now, orderId);

  const updated = rowToOrder(
    db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown>
  );
  orderEvents.emit(`order:${orderId}`, updated);
  orderEvents.emit(`user:${updated.user_id}`, updated);
  return updated;
}

export function advanceOrderStatus(user: UserProfile, orderId: string): OrderDTO {
  const existing = trackOrder(user, orderId);
  if (existing.status === 'DELIVERED' || existing.status === 'CANCELLED') {
    throw new GuardrailError(
      { code: 'INVALID_STATE', message: `Order ${orderId} is already ${existing.status}.` },
      409
    );
  }
  const timer = simTimers.get(orderId);
  if (timer) {
    clearTimeout(timer);
    simTimers.delete(orderId);
  }
  const updated = advanceOrderStatusSystem(orderId)!;
  if (updated.status !== 'DELIVERED' && updated.status !== 'CANCELLED') {
    scheduleOrderSimulation(orderId);
  }
  return updated;
}

export function placeOrder(
  user: UserProfile,
  confirmationId: string | undefined | null,
  options: { confirm_high_value?: boolean; group_code?: string; payment_method?: PaymentMethod } = {}
): OrderDTO {
  if (!confirmationId || !confirmationId.trim()) {
    throw new GuardrailError(
      {
        code: 'CONFIRMATION_REQUIRED',
        message: 'place_order requires a valid confirmation_id returned by preview_order.',
      },
      400
    );
  }

  const db = getDb();
  const cnf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ?')
    .get(confirmationId.trim()) as Record<string, unknown> | undefined;

  if (!cnf || String(cnf.user_id) !== user.id) {
    throw new GuardrailError(
      {
        code: 'CONFIRMATION_INVALID',
        message: 'Confirmation ID is invalid or does not belong to the authenticated user.',
      },
      400
    );
  }

  if (cnf.used_at) {
    throw new GuardrailError(
      {
        code: 'CONFIRMATION_USED',
        message: 'Confirmation ID has already been used. Call preview_order again to create a new confirmation.',
      },
      409
    );
  }

  if (new Date(String(cnf.expires_at)).getTime() <= Date.now()) {
    throw new GuardrailError(
      {
        code: 'CONFIRMATION_EXPIRED',
        message: 'Confirmation ID has expired. Call preview_order again to get a fresh confirmation ID.',
      },
      410
    );
  }

  const cart = getCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new GuardrailError(
      { code: 'EMPTY_CART', message: 'Your cart is empty. Cannot place order.' },
      400
    );
  }

  // Re-verify restaurant open and all item guardrails right at checkout
  const restRow = db
    .prepare('SELECT id, name, is_open FROM restaurants WHERE id = ?')
    .get(cart.restaurant.id) as { id: string; name: string; is_open: number };
  assertRestaurantOpen(restRow);

  for (const item of cart.items) {
    const dishRow = db.prepare('SELECT * FROM dishes WHERE id = ?').get(item.dish_id) as unknown as RawDishRow;
    assertDishSafeForUser(user, dishRow);
  }

  // Verify cart hasn't changed since preview_order issued the confirmation ID
  const currentHash = computeCartHash(
    user.id,
    cart.restaurant.id,
    cart.items,
    user.address,
    cart.total
  );
  if (currentHash !== String(cnf.cart_hash)) {
    throw new GuardrailError(
      {
        code: 'CONFIRMATION_STALE_CART',
        message: 'Your cart or delivery address changed after preview_order. Call preview_order again.',
      },
      409
    );
  }

  if (Boolean(cnf.requires_high_value_ack) && !options.confirm_high_value) {
    throw new GuardrailError(
      {
        code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
        message: `Order total ₹${cart.total} exceeds ₹${CONFIG.HIGH_VALUE_THRESHOLD}. Re-confirm with the user and call place_order with confirm_high_value: true.`,
        details: { total: cart.total, threshold: CONFIG.HIGH_VALUE_THRESHOLD },
      },
      409
    );
  }

  const orderId = `ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const paymentMethod: PaymentMethod = options.payment_method || 'UPI_SIM';
  const paymentStatus: PaymentStatus = paymentMethod === 'COD' ? 'PENDING_COD' : 'PAID_SIM';
  const paymentRef =
    paymentMethod === 'COD'
      ? null
      : `SIM-${paymentMethod === 'UPI_SIM' ? 'UPI' : 'CARD'}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const history: OrderHistoryEvent[] = [
    { status: 'PLACED', at: now, message: statusMessage('PLACED', cart.restaurant.name) },
  ];

  db.exec('BEGIN');
  try {
    const used = db
      .prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(now, confirmationId.trim());
    if (used.changes === 0) {
      throw new GuardrailError(
        { code: 'CONFIRMATION_USED', message: 'Confirmation ID was already consumed.' },
        409
      );
    }

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, confirmation_id, status,
        subtotal, delivery_fee, tax, total, delivery_address, eta_minutes,
        payment_method, payment_status, payment_ref,
        items_json, status_history_json, group_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant.id,
      cart.restaurant.name,
      confirmationId.trim(),
      cart.subtotal,
      cart.delivery_fee,
      cart.tax,
      cart.total,
      user.address,
      cart.eta_minutes,
      paymentMethod,
      paymentStatus,
      paymentRef,
      JSON.stringify(cart.items),
      JSON.stringify(history),
      options.group_code || null,
      now,
      now
    );

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    if (options.group_code) {
      db.prepare("UPDATE group_orders SET status = 'ORDERED', order_id = ? WHERE code = ?").run(
        orderId,
        options.group_code
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const order = trackOrder(user, orderId);
  orderEvents.emit(`order:${orderId}`, order);
  orderEvents.emit(`user:${user.id}`, order);
  scheduleOrderSimulation(orderId);
  return order;
}

export function trackOrder(user: UserProfile, orderId: string): OrderDTO {
  const row = getDb()
    .prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?)')
    .get(orderId.trim()) as Record<string, unknown> | undefined;
  if (!row) {
    throw new GuardrailError({ code: 'NOT_FOUND', message: `Order "${orderId}" not found.` }, 404);
  }
  if (String(row.user_id) !== user.id) {
    throw new GuardrailError(
      { code: 'FORBIDDEN', message: 'You do not have permission to access this order.' },
      403
    );
  }
  return rowToOrder(row);
}

export function listOrders(user: UserProfile, limit = 20): OrderDTO[] {
  const rows = getDb()
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(user.id, limit) as unknown as Record<string, unknown>[];
  return rows.map(rowToOrder);
}

export function cancelOrder(user: UserProfile, orderId: string, reason?: string): OrderDTO {
  const order = trackOrder(user, orderId);
  if (order.status === 'CANCELLED') {
    throw new GuardrailError(
      { code: 'INVALID_STATE', message: `Order ${order.id} is already cancelled.` },
      409
    );
  }
  if (order.status === 'OUT_FOR_DELIVERY' || order.status === 'DELIVERED') {
    throw new GuardrailError(
      {
        code: 'INVALID_STATE',
        message: `Order ${order.id} is already ${order.status} and can no longer be cancelled.`,
      },
      409
    );
  }

  const timer = simTimers.get(order.id);
  if (timer) {
    clearTimeout(timer);
    simTimers.delete(order.id);
  }

  const now = new Date().toISOString();
  const history: OrderHistoryEvent[] = [
    ...order.status_history,
    {
      status: 'CANCELLED',
      at: now,
      message: reason ? `Cancelled: ${reason}` : 'Order cancelled by user.',
    },
  ];
  const nextPayStatus: PaymentStatus =
    order.payment_status === 'PAID_SIM' ? 'REFUNDED_SIM' : order.payment_status;
  getDb()
    .prepare(`
      UPDATE orders SET status = 'CANCELLED', payment_status = ?, status_history_json = ?, eta_minutes = 0, updated_at = ?
      WHERE id = ?
    `)
    .run(nextPayStatus, JSON.stringify(history), now, order.id);

  const updated = trackOrder(user, order.id);
  orderEvents.emit(`order:${order.id}`, updated);
  orderEvents.emit(`user:${user.id}`, updated);
  return updated;
}

export interface UsualOrderDTO {
  restaurant_id: string;
  restaurant_name: string;
  dish_id: string;
  dish_name: string;
  order_count: number;
  last_price: number;
}

export function getUserOrderMemory(user: UserProfile): UsualOrderDTO[] {
  const orders = listOrders(user, 25).filter((o) => o.status !== 'CANCELLED');
  const map = new Map<string, UsualOrderDTO>();
  for (const o of orders) {
    for (const item of o.items) {
      const key = `${o.restaurant_id}:${item.dish_id}`;
      const existing = map.get(key);
      if (existing) {
        existing.order_count += item.quantity;
      } else {
        map.set(key, {
          restaurant_id: o.restaurant_id,
          restaurant_name: o.restaurant_name,
          dish_id: item.dish_id,
          dish_name: item.name,
          order_count: item.quantity,
          last_price: item.unit_price,
        });
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.order_count - a.order_count)
    .slice(0, 5);
}

export function getSmartSuggestions(user: UserProfile): {
  time_of_day: string;
  meal_slot: string;
  weather: { condition: string; tempC: number; advisory: string; vibe: string };
  usual: UsualOrderDTO[];
  recommended_prompts: string[];
  recommended_dishes: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    cuisine: string;
    price: number;
    eta_minutes: number;
    spice_level: number;
    reason: string;
  }>;
} {
  const hour = new Date().getHours();
  let mealSlot = 'Dinner';
  let preferredCuisines = ['North Indian', 'Biryani', 'South Indian'];
  let spiceRange: [number, number] = [2, 4];

  if (hour >= 5 && hour < 11) {
    mealSlot = 'Breakfast';
    preferredCuisines = ['South Indian', 'Healthy', 'Street Food'];
    spiceRange = [1, 3];
  } else if (hour >= 11 && hour < 16) {
    mealSlot = 'Lunch';
    preferredCuisines = ['North Indian', 'South Indian', 'Healthy', 'Biryani'];
    spiceRange = [1, 4];
  } else if (hour >= 16 && hour < 19) {
    mealSlot = 'Evening Snacks';
    preferredCuisines = ['Street Food', 'Desserts', 'South Indian'];
    spiceRange = [2, 5];
  } else if (hour >= 22 || hour < 5) {
    mealSlot = 'Late Night';
    preferredCuisines = ['Biryani', 'Street Food', 'Desserts', 'Chinese'];
    spiceRange = [2, 5];
  }

  const cityInfo = resolveCity(user.city);
  const usual = getUserOrderMemory(user);
  const restaurants = searchRestaurants(user, {
    city: user.city,
    open_only: true,
    max_price: user.default_budget,
    limit: 20,
  });

  const recs: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    cuisine: string;
    price: number;
    eta_minutes: number;
    spice_level: number;
    reason: string;
  }> = [];

  for (const r of restaurants) {
    if (!preferredCuisines.includes(r.cuisine) && recs.length >= 2) continue;
    for (const d of r.matching_dishes || []) {
      if (!d.safe_for_user) continue;
      if (d.spice_level < spiceRange[0] || d.spice_level > spiceRange[1]) continue;
      if (recs.some((x) => x.name === d.name)) continue;
      recs.push({
        dish_id: d.id,
        name: d.name,
        restaurant_id: r.id,
        restaurant_name: r.name,
        cuisine: r.cuisine,
        price: d.price,
        eta_minutes: d.eta_minutes,
        spice_level: d.spice_level,
        reason:
          cityInfo.weather.vibe === 'rainy'
            ? `Great for ${cityInfo.weather.condition.toLowerCase()} in ${user.city}`
            : `Top-rated ${mealSlot.toLowerCase()} pick (${d.eta_minutes}m ETA)`,
      });
      if (recs.length >= 4) break;
    }
    if (recs.length >= 4) break;
  }

  const prompts: string[] = [];
  if (usual.length > 0) {
    prompts.push(`Order my usual ${usual[0].dish_name} from ${usual[0].restaurant_name}`);
  }
  prompts.push(`Something spicy under ₹${Math.min(350, user.default_budget)} arriving fast`);
  prompts.push(
    user.diet === 'jain'
      ? `Light Jain ${mealSlot.toLowerCase()} under ₹400`
      : `Kuch tasty ${mealSlot.toLowerCase()} dikhao under ₹${user.default_budget}`
  );
  prompts.push('A dessert under ₹200');

  return {
    time_of_day: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    meal_slot: mealSlot,
    weather: cityInfo.weather,
    usual,
    recommended_prompts: prompts,
    recommended_dishes: recs,
  };
}

// --- Bonus: Group Orders ---

export interface GroupOrderDTO {
  code: string;
  host_user_id: string;
  title: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  city: string;
  diet_lock: DietType;
  allergens_lock: string[];
  status: 'OPEN' | 'ORDERED' | 'CLOSED';
  order_id: string | null;
  items: Array<{
    id: string;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal: number;
  created_at: string;
}

export function createGroupOrder(
  host: UserProfile,
  input: { title?: string; restaurant_id?: string; enforce_host_diet?: boolean }
): GroupOrderDTO {
  const db = getDb();
  let restId: string | null = null;
  if (input.restaurant_id) {
    const rest = db
      .prepare('SELECT id, name, is_open FROM restaurants WHERE UPPER(id) = UPPER(?)')
      .get(input.restaurant_id.trim()) as { id: string; name: string; is_open: number } | undefined;
    if (!rest) {
      throw new GuardrailError({ code: 'NOT_FOUND', message: 'Restaurant not found.' }, 404);
    }
    assertRestaurantOpen(rest);
    restId = rest.id;
  }

  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const title = input.title?.trim() || `${host.name.split(' ')[0]}'s Group Order`;
  const dietLock = input.enforce_host_diet === false ? 'nonveg' : host.diet;

  db.prepare(`
    INSERT INTO group_orders (code, host_user_id, title, restaurant_id, city, diet_lock, allergens_lock, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN')
  `).run(code, host.id, title, restId, host.city, dietLock, JSON.stringify(host.allergens));

  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrderDTO {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT g.*, r.name AS restaurant_name
      FROM group_orders g
      LEFT JOIN restaurants r ON r.id = g.restaurant_id
      WHERE UPPER(g.code) = UPPER(?)
    `)
    .get(code.trim()) as Record<string, unknown> | undefined;

  if (!row) {
    throw new GuardrailError({ code: 'NOT_FOUND', message: `Group order "${code}" not found.` }, 404);
  }

  const itemsRaw = db
    .prepare('SELECT * FROM group_order_items WHERE group_code = ? ORDER BY created_at ASC')
    .all(String(row.code)) as unknown as Array<{
    id: string;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
  }>;

  const items = itemsRaw.map((i) => ({
    ...i,
    line_total: i.unit_price * i.quantity,
  }));

  return {
    code: String(row.code),
    host_user_id: String(row.host_user_id),
    title: String(row.title),
    restaurant_id: row.restaurant_id ? String(row.restaurant_id) : null,
    restaurant_name: row.restaurant_name ? String(row.restaurant_name) : null,
    city: String(row.city),
    diet_lock: normalizeDiet(String(row.diet_lock)),
    allergens_lock: normalizeAllergens(JSON.parse(String(row.allergens_lock || '[]'))),
    status: row.status as 'OPEN' | 'ORDERED' | 'CLOSED',
    order_id: row.order_id ? String(row.order_id) : null,
    items,
    subtotal: items.reduce((s, i) => s + i.line_total, 0),
    created_at: String(row.created_at),
  };
}

export function addGroupOrderItem(
  code: string,
  participantName: string,
  dishId: string,
  quantity = 1
): GroupOrderDTO {
  const group = getGroupOrder(code);
  if (group.status !== 'OPEN') {
    throw new GuardrailError(
      { code: 'INVALID_STATE', message: `Group order ${group.code} is ${group.status}.` },
      409
    );
  }
  const db = getDb();
  const dish = db.prepare('SELECT * FROM dishes WHERE UPPER(id) = UPPER(?)').get(dishId.trim()) as
    | RawDishRow
    | undefined;
  if (!dish) {
    throw new GuardrailError({ code: 'NOT_FOUND', message: `Dish "${dishId}" not found.` }, 404);
  }
  const rest = db
    .prepare('SELECT id, name, is_open FROM restaurants WHERE id = ?')
    .get(dish.restaurant_id) as { id: string; name: string; is_open: number };
  assertRestaurantOpen(rest);

  if (group.restaurant_id && group.restaurant_id !== dish.restaurant_id) {
    throw new GuardrailError(
      {
        code: 'CROSS_RESTAURANT_CART',
        message: `This group order is locked to ${group.restaurant_name || group.restaurant_id}.`,
      },
      409
    );
  }

  // Enforce group dietary & allergen locks!
  assertDishSafeForUser({ diet: group.diet_lock, allergens: group.allergens_lock }, dish);

  if (!group.restaurant_id) {
    db.prepare('UPDATE group_orders SET restaurant_id = ? WHERE code = ?').run(rest.id, group.code);
  }

  const itemId = `gi_${crypto.randomBytes(6).toString('hex')}`;
  db.prepare(`
    INSERT INTO group_order_items (id, group_code, participant_name, dish_id, dish_name, unit_price, quantity)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(itemId, group.code, participantName.trim() || 'Friend', dish.id, dish.name, dish.price, Math.max(1, Math.floor(quantity)));

  const updated = getGroupOrder(group.code);
  orderEvents.emit(`group:${group.code}`, updated);
  return updated;
}

export function loadGroupIntoHostCart(host: UserProfile, code: string): CartDTO {
  const group = getGroupOrder(code);
  if (group.host_user_id !== host.id) {
    throw new GuardrailError(
      { code: 'FORBIDDEN', message: 'Only the group host can checkout this group order.' },
      403
    );
  }
  if (group.items.length === 0) {
    throw new GuardrailError({ code: 'EMPTY_CART', message: 'Group order has no items yet.' }, 400);
  }

  clearCart(host);
  for (const item of group.items) {
    addToCart(host, item.dish_id, item.quantity, { replace_cart: true });
  }
  return getCart(host);
}

export function getCitiesMeta() {
  return Object.values(CITIES);
}
