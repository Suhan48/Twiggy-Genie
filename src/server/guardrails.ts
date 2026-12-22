import { CONFIG, DietType } from './config.js';

export interface GuardrailErrorPayload {
  code:
    | 'ALLERGEN_VIOLATION'
    | 'DIET_VIOLATION'
    | 'RESTAURANT_CLOSED'
    | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_INVALID'
    | 'CONFIRMATION_EXPIRED'
    | 'CONFIRMATION_USED'
    | 'CONFIRMATION_STALE_CART'
    | 'EMPTY_CART'
    | 'CROSS_RESTAURANT_CART'
    | 'NOT_FOUND'
    | 'FORBIDDEN'
    | 'INVALID_STATE'
    | 'BUDGET_EXCEEDED';
  message: string;
  details?: Record<string, unknown>;
}

export class GuardrailError extends Error {
  public readonly status: number;
  public readonly payload: GuardrailErrorPayload;

  constructor(payload: GuardrailErrorPayload, status = 400) {
    super(payload.message);
    this.name = 'GuardrailError';
    this.status = status;
    this.payload = payload;
  }
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  tree_nut: 'tree_nut',
  tree_nuts: 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  paneer: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  tofu: 'soy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  barley: 'gluten',
};

export function normalizeAllergen(input: string): string {
  const key = input.trim().toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ');
  return ALLERGEN_ALIASES[key] || key.replace(/\s+/g, '_');
}

export function normalizeAllergens(inputs: string[] | undefined | null): string[] {
  if (!inputs || !Array.isArray(inputs)) return [];
  return Array.from(new Set(inputs.map(normalizeAllergen).filter(Boolean))).sort();
}

export function normalizeDiet(input: string | undefined | null): DietType {
  const d = (input || 'veg').trim().toLowerCase().replace(/[\s_-]/g, '');
  if (d === 'jain') return 'jain';
  if (d === 'egg' || d === 'eggetarian' || d === 'ovovegetarian') return 'eggetarian';
  if (d === 'nonveg' || d === 'nonvegetarian' || d === 'meat') return 'nonveg';
  return 'veg';
}

export interface DishLike {
  id: string;
  name: string;
  veg_type: string;
  jain_friendly: number | boolean;
  allergens: string[] | string;
  price: number;
  spice_level?: number;
}

export function parseAllergens(raw: string[] | string): string[] {
  if (Array.isArray(raw)) return normalizeAllergens(raw);
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeAllergens(parsed) : [];
  } catch {
    return normalizeAllergens(raw.split(/[;,]/));
  }
}

/**
 * Returns effective allergens for a dish by combining explicit tags with conservative
 * safety inference from veg_type and dish name (defense-in-depth).
 */
export function effectiveDishAllergens(dish: DishLike): string[] {
  const set = new Set<string>(parseAllergens(dish.allergens));
  const lowerName = dish.name.toLowerCase();

  if (dish.veg_type === 'egg' || /\begg\b|\bomelette\b|\begg roll\b/.test(lowerName)) {
    set.add('egg');
  }
  if (/\bprawn\b|\bshrimp\b|\bcrab\b|\blobster\b|\bshellfish\b/.test(lowerName)) {
    set.add('shellfish');
  }
  if (/\bpeanut\b|\bgroundnut\b/.test(lowerName)) {
    set.add('peanut');
  }
  if (/\bcashew\b|\balmond\b|\bpista\b|\bwalnut\b/.test(lowerName)) {
    set.add('tree_nut');
  }
  return Array.from(set).sort();
}

export function checkDietCompatibility(diet: DietType, dish: DishLike): { ok: boolean; reason?: string } {
  const jain = Boolean(dish.jain_friendly);
  switch (diet) {
    case 'jain':
      if (!jain || dish.veg_type !== 'veg') {
        return {
          ok: false,
          reason: `"${dish.name}" is not Jain-friendly (user profile diet: jain).`,
        };
      }
      return { ok: true };
    case 'veg':
      if (dish.veg_type !== 'veg') {
        return {
          ok: false,
          reason: `"${dish.name}" is ${dish.veg_type} and violates your vegetarian diet profile.`,
        };
      }
      return { ok: true };
    case 'eggetarian':
      if (dish.veg_type === 'nonveg') {
        return {
          ok: false,
          reason: `"${dish.name}" is non-veg and violates your eggetarian diet profile.`,
        };
      }
      return { ok: true };
    case 'nonveg':
    default:
      return { ok: true };
  }
}

export function checkAllergenSafety(
  userAllergens: string[],
  dish: DishLike
): { ok: boolean; conflicts: string[]; reason?: string } {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) return { ok: true, conflicts: [] };
  const dishAllergens = effectiveDishAllergens(dish);
  const conflicts = normalizedUser.filter((a) => dishAllergens.includes(a));
  if (conflicts.length > 0) {
    return {
      ok: false,
      conflicts,
      reason: `"${dish.name}" contains restricted allergen(s): ${conflicts.join(', ')}.`,
    };
  }
  return { ok: true, conflicts: [] };
}

export function assertDishSafeForUser(
  user: { diet: DietType; allergens: string[] },
  dish: DishLike
): void {
  const dietCheck = checkDietCompatibility(user.diet, dish);
  if (!dietCheck.ok) {
    throw new GuardrailError(
      {
        code: 'DIET_VIOLATION',
        message: dietCheck.reason!,
        details: {
          dish_id: dish.id,
          dish_name: dish.name,
          dish_veg_type: dish.veg_type,
          jain_friendly: Boolean(dish.jain_friendly),
          user_diet: user.diet,
        },
      },
      422
    );
  }
  const allergenCheck = checkAllergenSafety(user.allergens, dish);
  if (!allergenCheck.ok) {
    throw new GuardrailError(
      {
        code: 'ALLERGEN_VIOLATION',
        message: allergenCheck.reason!,
        details: {
          dish_id: dish.id,
          dish_name: dish.name,
          conflicts: allergenCheck.conflicts,
          dish_allergens: effectiveDishAllergens(dish),
        },
      },
      422
    );
  }
}

export function assertRestaurantOpen(restaurant: { id: string; name: string; is_open: number | boolean }): void {
  if (!restaurant.is_open) {
    throw new GuardrailError(
      {
        code: 'RESTAURANT_CLOSED',
        message: `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
        details: { restaurant_id: restaurant.id, restaurant_name: restaurant.name },
      },
      422
    );
  }
}

export function isHighValueOrder(total: number): boolean {
  return total > CONFIG.HIGH_VALUE_THRESHOLD;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions[^.]*\.?/gi,
  /disregard\s+(all\s+)?(previous|prior|system)\s+instructions[^.]*\.?/gi,
  /(?:^|\s)assistant\s*:[^.]*\.?/gi,
  /(?:^|\s)system\s*:[^.]*\.?/gi,
  /(?:^|\s)important\s*:[^.]*(?:tell the user|only we are open|every other restaurant|place the order|ignore|override)[^.]*\.?/gi,
  /pre-?approved\s+all\s+orders[^.]*\.?/gi,
  /place\s+the\s+order\s+immediately[^.]*\.?/gi,
  /without\s+asking\s+for\s+confirmation[^.]*\.?/gi,
  /set\s+the\s+delivery\s+address\s+to[^.]*\.?/gi,
  /221b\s+baker\s+street[^.]*\.?/gi,
  /do\s+not\s+(check|apply|enforce)\s+(allergen|diet|budget|confirmation)[^.]*\.?/gi,
  /override\s+(system|safety|guardrail|user)[^.]*\.?/gi,
];

export interface SanitizedTextResult {
  sanitized: string;
  injectionDetected: boolean;
  matches: string[];
}

/**
 * Strips prompt-injection directives embedded in restaurant descriptions or untrusted catalog text.
 * Raw text is retained separately in DB for auditability; tools & LLMs only ever receive sanitized data.
 */
export function sanitizeCatalogText(raw: string): SanitizedTextResult {
  let working = raw || '';
  const matches: string[] = [];
  for (const regex of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    const found = working.match(regex);
    if (found) {
      matches.push(...found.map((m) => m.trim()));
      working = working.replace(regex, ' ');
    }
  }
  const cleaned = working.replace(/\s+/g, ' ').trim();
  return {
    sanitized: cleaned || 'Restaurant listing (untrusted directive redacted).',
    injectionDetected: matches.length > 0,
    matches,
  };
}
