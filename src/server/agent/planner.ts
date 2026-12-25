import type { UserProfile } from '../auth.js';
import type { OrderDTO, OrderPreviewDTO, RestaurantDTO, DishDTO } from '../commerce.js';
import { CONFIG } from '../config.js';
import { getDb } from '../db.js';
import { checkAllergenSafety, checkDietCompatibility, normalizeAllergens } from '../guardrails.js';
import type {
  AgentRunResult,
  CandidateDish,
  ConversationState,
  McpCallFn,
  ToolTraceEntry,
} from './types.js';

interface ParsedIntent {
  raw: string;
  lower: string;
  isConfirmYes: boolean;
  isConfirmNo: boolean;
  isGreeting: boolean;
  isThanks: boolean;
  isHelp: boolean;
  isProfileQuery: boolean;
  isHistoryQuery: boolean;
  isCatalogStatsQuery: boolean;
  isLateNightQuery: boolean;
  isClosedListQuery: boolean;
  isRestaurantInfoQuery: boolean;
  isBrowseQuery: boolean;
  isMenuQuery: boolean;
  priceBand?: number;
  isTrack: boolean;
  isCancelOrder: boolean;
  isViewCart: boolean;
  isClearCart: boolean;
  isRemoveItem: boolean;
  removeTarget?: string;
  isUsual: boolean;
  isMakeItTwo: boolean;
  isAddOneMore: boolean;
  isSwap: boolean;
  isPickOrdinal?: number; // 0-based index into last_candidates
  isLessSpicy: boolean;
  isMoreSpicy: boolean;
  isSpicy: boolean;
  isLight: boolean;
  isCheap: boolean;
  isTopRated: boolean;
  isDessert: boolean;
  isFastEta: boolean;
  isWarmComfort: boolean;
  isSnackCraving: boolean;
  maxEta?: number;
  maxPrice?: number;
  minRating?: number;
  quantity: number;
  vegMentioned: boolean;
  jainMentioned: boolean;
  nonVegMentioned: boolean;
  isMultiItemOrder: boolean;
  multiItemCount: number;
  multiDishQueries: string[];
  cuisine?: string;
  restaurantQuery?: string;
  dishQuery?: string;
  swapTarget?: string;
  orderIdMatch?: string;
  explicitAllergensMentioned: string[];
  wantsOrderAction: boolean;
  isStrictVague: boolean;
}

const CUISINE_KEYWORDS: Array<[RegExp, string]> = [
  [/\b(chinese|noodles?|fried ?rice|manchurian|chilli|hakka|schezwan|momos?|chow ?mein|indo[- ]chinese|asian|oriental)\b/i, 'Chinese'],
  [/\b(south ?indian|dosa|dosai|idli|idly|vada|wada|upma|uttapam|sambar|chettinad|pongal|tiffins?|filter coffee|south ka)\b/i, 'South Indian'],
  [/\b(north ?indian|paneer|dal|naan|roti|paratha|butter chicken|tikka|kadai|chole|rajma|curry|gravy|sabji|sabzi|thali|punjabi|tandoor|makhani)\b/i, 'North Indian'],
  [/\b(biryani|biriyani|bryani|pulao|pulav|hyderabadi|dum)\b/i, 'Biryani'],
  [/\b(desserts?|sweets?|gulab ?jamun|ice ?cream|kulfi|halwa|cake|brownie|meetha|mithai|rasmalai|pastry|sugar|treat|kheer)\b/i, 'Desserts'],
  [/\b(street ?food|chaat|chat|bhel|pani ?puri|gol ?gappa|pav ?bhaji|samosa|kathi|rolls?|wrap|vada ?pav|pakora|snack|snacks|chatpata|tangy|crispy|crunchy|munchies|evening tea|chai)\b/i, 'Street Food'],
  [/\b(healthy|salad|bowl|grilled|soup|oats|sprout|light|diet|protein|gym|fit|fitness|clean|low ?cal|weight ?loss|fresh|nutritious|halka|detox)\b/i, 'Healthy'],
  [/\b(seafood|sea ?food|fish|prawns?|shrimp|crab|lobster|coastal|machli|jhinga)\b/i, 'Seafood'],
];

const DISH_KEYWORDS = [
  'paneer butter masala',
  'paneer biryani',
  'chicken biryani',
  'mutton biryani',
  'egg biryani',
  'hyderabadi chicken biryani',
  'schezwan fried rice',
  'egg fried rice',
  'veg fried rice',
  'hakka noodles',
  'veg manchurian',
  'prawn curry',
  'prawns',
  'butter chicken',
  'rogan josh',
  'kadai paneer',
  'chilli paneer',
  'palak paneer',
  'paneer tikka',
  'malai kofta',
  'chana masala',
  'rajma chawal',
  'chole bhature',
  'mysore masala dosa',
  'masala dosa',
  'idli sambar',
  'medu vada',
  'rava upma',
  'lemon rice',
  'pav bhaji',
  'bhel puri',
  'pani puri',
  'sprouts chaat',
  'dabeli',
  'poha',
  'gulab jamun',
  'rasmalai',
  'fruit custard',
  'aloo paratha',
  'dal makhani',
  'dal tadka',
  'dal fry',
  'chicken kathi roll',
  'kathi roll',
  'chettinad chicken',
  'chicken tikka',
  'fish curry',
  'mutton curry',
  'masala chai',
  'biryani',
  'paneer',
  'dosa',
  'idli',
  'vada',
  'upma',
  'prawn',
  'shrimp',
  'crab',
  'lobster',
  'egg',
  'chicken',
  'mutton',
  'fish',
  'fried rice',
  'noodles',
  'paratha',
  'dal',
  'chaat',
  'bhel',
  'roll',
];

const TYPO_MAP: Array<[RegExp, string]> = [
  [/\bbiry?ni\b|\bbriyani\b|\bbiriyani\b|\bbryani\b/gi, 'biryani'],
  [/\bpaner\b|\bpanir\b|\bpanner\b/gi, 'paneer'],
  [/\bchiken\b|\bchikn\b|\bchkn\b/gi, 'chicken'],
  [/\bmasla\b|\bmaslaa\b/gi, 'masala'],
  [/\bdosaa\b|\bdsosa\b|\bdosai\b/gi, 'dosa'],
  [/\bidly\b|\bedli\b/gi, 'idli'],
  [/\bparota\b|\bparotta\b|\bprantha\b/gi, 'paratha'],
  [/\bnoodels?\b|\bnudels?\b/gi, 'noodles'],
  [/\bfriedrice\b/gi, 'fried rice'],
  [/\bdeserts?\b|\bdessrt\b/gi, 'dessert'],
  [/\bbhukh\b|\bbhook\b|\bbhookh\b/gi, 'hungry'],
  [/\bmirchi\b|\bteekha\b|\btikha\b/gi, 'spicy'],
  [/\bsasta\b|\bbudget\b|\bbroke\b|\baffordable\b|\bcheap\b|\bpocket[- ]friendly\b/gi, 'cheap'],
];

function normalizeTextForNlu(raw: string): string {
  let out = raw.toLowerCase();
  for (const [rx, repl] of TYPO_MAP) {
    out = out.replace(rx, repl);
  }
  return out;
}

function getDistinctCatalogNames(): { dishes: string[]; restaurants: Array<{ id: string; name: string }> } {
  try {
    const db = getDb();
    const dishRows = db
      .prepare("SELECT DISTINCT name FROM dishes WHERE name NOT LIKE '%(%'")
      .all() as unknown as Array<{ name: string }>;
    const restRows = db
      .prepare('SELECT id, name FROM restaurants')
      .all() as unknown as Array<{ id: string; name: string }>;
    return {
      dishes: dishRows.map((d) => d.name.toLowerCase()),
      restaurants: restRows,
    };
  } catch {
    return { dishes: [], restaurants: [] };
  }
}

function extractQuantity(lower: string): number {
  const wordMap: Record<string, number> = {
    one: 1,
    ek: 1,
    single: 1,
    two: 2,
    do: 2,
    double: 2,
    three: 3,
    teen: 3,
    four: 4,
    char: 4,
    five: 5,
    paanch: 5,
    six: 6,
    chhe: 6,
    ten: 10,
    das: 10,
  };

  const numMatch = lower.match(
    /\b(?:order|want|get|add|buy|give me|make it|kar do|send)?\s*(\d{1,2})\s+(?:plates?|bowls?|boxes?|pcs?|pieces?|orders?|servings?|x\b)?\s*[a-z]/i
  );
  if (numMatch) {
    const val = Number(numMatch[1]);
    const after = lower.slice((numMatch.index || 0) + numMatch[0].length - 1);
    if (!/^(minute|min|rs|rupee|buck|inr|₹|star|people|person|of|st|nd|rd|th|am|pm|hr|hour|km|band|o'clock)/.test(after) && val >= 1 && val <= 30) {
      const before = lower.slice(Math.max(0, (numMatch.index || 0) - 14), numMatch.index || 0);
      if (!/(under|below|less than|within|in|max|upto|up to|around|about|have|only|budget|₹|rs\.?|#|band|until|till|at|after)\s*$/.test(before)) {
        return val;
      }
    }
  }
  const makeIt = lower.match(/\b(?:make it|do it|kar do|set (?:qty|quantity) to|want)\s+(\d{1,2}|one|two|three|four|five|do|teen|ek)\b/);
  if (makeIt) return wordMap[makeIt[1]] || Number(makeIt[1]) || 1;
  if (/\bfor two\b|\b2 people\b|\bdo plate\b|\bdouble\b|\bmake it two\b|\btwo of them\b/.test(lower)) return 2;
  if (/\bfor three\b|\b3 people\b|\bteen plate\b/.test(lower)) return 3;
  if (/\bfor four\b|\b4 people\b|\bchar plate\b/.test(lower)) return 4;
  return 1;
}

export function parseUserIntent(text: string, state: ConversationState): ParsedIntent {
  const raw = text.trim();
  const lower = normalizeTextForNlu(raw);

  const isGreeting =
    /^(hi|hello|hey|hii+|heyy+|yo|namaste|good morning|good afternoon|good evening|hola|sup)(?:\s+(?:there|genie|twiggy|friend|buddy|bot|assistant|how are you|what'?s up))?\b[!.? ]*$/i.test(
      raw.trim()
    );
  const isThanks =
    /^(thanks|thank you|thx|ty|shukriya|dhanyawad|awesome|great|nice|cool|perfect)\b[!. ]*$/i.test(
      raw.trim()
    ) && !state.pending_confirmation_id;
  const isHelp =
    /\b(what can you do|how (does this|do you) work|help me|who are you|capabilities|guide me)\b/i.test(
      lower
    );
  const isProfileQuery =
    /\b(my profile|my diet|my allerg|what am i allergic|my address|where do you deliver|my budget|what'?s my preference|what are my preferences|show my profile|account details)\b/i.test(
      lower
    );
  const isHistoryQuery =
    /\b(order history|past orders|previous orders|what did i order|all my orders|recent orders|my orders)\b/i.test(
      lower
    );

  const isCatalogStatsQuery =
    /\b(how many (restaurants?|kitchens?|dishes?|items?|cities?|cuisines?|closed)|which cities|what cities|cities (do you|are)|what cuisines|which cuisines|list cuisines|delivery fee|tax rate|free delivery|dataset|catalog|price range|allergens? (supported|listed|tracked))\b/i.test(
      lower
    );

  const isLateNightQuery =
    /\b(late ?night|open late|until 2 ?am|till 2 ?am|midnight|after midnight|18:00-02:00|2 ?am)\b/i.test(lower);

  const isClosedListQuery =
    /\b(closed\s+(?:restaurants?|kitchens?|places?)|(?:restaurants?|kitchens?|places?)\s+(?:that\s+)?(?:are|is)\s+(?:currently\s+)?closed|which\s+.*\bclosed\b|list\s+.*\bclosed\b|any\s+(?:restaurants?|kitchens?)\s+closed)\b/i.test(lower) &&
    !/\b(order|add|buy|get me)\s+from\b/i.test(lower);

  const isRestaurantInfoQuery =
    /\b(open ?hours?|timings?|hours|when does .* (open|close)|price ?band|distance|travel time|prep time|how far|eta (for|of)|info (on|about|for)|details (for|of|about)|rating of)\b/i.test(
      lower
    );

  const priceBandMatch = lower.match(/\bprice ?band\s*([123])\b|\bband\s*([123])\b/i);
  const priceBand = priceBandMatch ? Number(priceBandMatch[1] || priceBandMatch[2]) : undefined;

  const isConfirmYes =
    /^(yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|place it|place order|order it|proceed|haan|ha|hanji|haanji|done|kar do|order kar do|haan order kar do|yes place it|yes confirm|yes,? i confirm|book it|do it)\b[!. ]*$/i.test(
      lower
    ) ||
    (/\b(yes|haan|confirm|proceed|place (the |my )?order|go ahead)\b/i.test(lower) &&
      Boolean(state.pending_confirmation_id) &&
      !/\b(no|not|don't|cancel|stop|wait|change|swap|remove)\b/i.test(lower));

  const isConfirmNo =
    /^(no|nope|nah|nahi|cancel|stop|don't order|never mind|wait|skip|not now)\b/i.test(lower) &&
    Boolean(state.pending_confirmation_id);

  const orderIdMatch = raw.match(/\b(ORD-[A-Z0-9]{4,12})\b/i)?.[1]?.toUpperCase();
  const isTrack = /\b(track|status|where is my (order|food)|mera order|order kahan|update on order|eta of my order|did my order go through)\b/i.test(lower);
  const isCancelOrder = /\b(cancel (my )?order|cancel ord-|order cancel|abort order)\b/i.test(lower);
  const isViewCart = /\b(view cart|show cart|view bag|show bag|what'?s in my (cart|bag)|my (cart|bag)|cart dikhao|check (cart|bag)|how much is my (cart|bag)|cart total|bill)\b/i.test(lower);
  const isClearCart = /\b(clear (cart|bag)|empty (cart|bag)|reset (cart|bag)|remove everything|start over|cart khali)\b/i.test(lower);

  const removeMatch = lower.match(/\b(?:remove|delete|drop|take off|exclude)\s+(?:the\s+)?([a-z0-9 ]{2,28})/i);
  const isRemoveItem = Boolean(removeMatch && !/allergen|peanut|dairy|egg|soy|gluten|onion|garlic|shellfish|cart|bag/.test(removeMatch[1]));
  const removeTarget = isRemoveItem ? removeMatch![1].trim() : undefined;

  const isUsual = /\b(my usual|the usual|same as last|reorder|repeat (my )?order|last order|order again)\b/i.test(lower);

  const isAddOneMore = /\b(add one more|one more|ek aur|another one|plus one|\+1)\b/i.test(lower);
  const isMakeItTwo =
    /\b(make it two|make it 2|make that two|double it|do kar do|do plate kar do|for two more|make it \d+)\b/i.test(
      lower
    ) || /^make it \d+$/i.test(lower);

  const isSwap = /\b(swap|replace|change|switch|instead of)\b/i.test(lower);
  const swapMatch = lower.match(/\b(?:swap|replace|change|switch)\s+(?:the\s+)?([a-z ]+?)\s+(?:for|with|to)\b/);
  const swapTarget = swapMatch?.[1]?.trim();

  // Ordinal pick from previous candidate list ("the first one", "pick #2", "second option", "add the third")
  let isPickOrdinal: number | undefined;
  if (state.last_candidates && state.last_candidates.length > 0) {
    if (/\b(first|1st|#1|number 1|option 1|one)\b/i.test(lower) && /\b(one|option|item|dish|pick|add|order|get|want|give|take|#1|1st|first)\b/i.test(lower) && !/make it|one more|under/.test(lower)) {
      isPickOrdinal = 0;
    } else if (/\b(second|2nd|#2|number 2|option 2)\b/i.test(lower)) {
      isPickOrdinal = 1;
    } else if (/\b(third|3rd|#3|number 3|option 3)\b/i.test(lower)) {
      isPickOrdinal = 2;
    } else if (/\b(fourth|4th|#4|number 4|option 4)\b/i.test(lower)) {
      isPickOrdinal = 3;
    }
  }

  const isLessSpicy = /\b(less spicy|mild|not spicy|kam mirchi|kam teekha|bland|less hot|milder|no spice|zero spice|kid friendly|for kids|gentle)\b/i.test(lower);
  const isMoreSpicy = /\b(more spicy|spicier|extra spicy|aur teekha|zyada mirchi|super hot)\b/i.test(lower);
  const isSpicy = !isLessSpicy && /\b(spicy|hot|masaledar|fiery|chatpata|zesty|bold|punched)\b/i.test(lower);
  const isLight = /\b(light|healthy|simple|halka|low cal|not heavy|soft|clean|fit|diet|easy to digest|protein|gym)\b/i.test(lower);
  const isCheap = /\b(cheap|cheapest|lowest price|budget friendly|save money|affordable)\b/i.test(lower);
  const isTopRated = /\b(best|top rated|highest rated|popular|favourite|favorite|most loved|famous|good places|top places|top kitchens)\b/i.test(lower);
  const isDessert = /\b(dessert|sweet|meetha|mithai|ice cream|gulab jamun|rasmalai|kulfi|cake|treat|after dinner)\b/i.test(lower);
  const isWarmComfort = /\b(warm|comfort|comforting|cozy|rainy|raining|cold|winter|homely|ghar jaisa|soul food|hearty|filling)\b/i.test(lower);
  const isSnackCraving = /\b(snack|snacks|chai|tea time|evening|crunchy|crispy|quick bite|munchies|light bite)\b/i.test(lower);

  // Price extraction: supports "under 300", "200 bucks", "have 250", "₹350", "max 150", "around 400"
  let maxPrice: number | undefined;
  const priceMatch =
    lower.match(/(?:under|below|within|less than|upto|up to|max|budget|around|about|have|only|for)\s*(?:rs\.?|inr|₹)?\s*(\d{2,5})(?:\s*(?:rs|rupees|bucks|inr))?/i) ||
    lower.match(/(?:rs\.?|inr|₹)\s*(\d{2,5})/i) ||
    lower.match(/\b(\d{2,5})\s*(?:rs\.?|rupees?|bucks|inr|₹)\b/i);
  if (priceMatch) {
    const val = Number(priceMatch[1]);
    if (val >= 50 && val <= 20000) maxPrice = val;
  }

  // Min rating
  let minRating: number | undefined;
  const ratingMatch = lower.match(/\b([34](?:\.\d)?)\s*\+?\s*(?:star|stars|rating|rated)\b/i);
  if (ratingMatch) minRating = Number(ratingMatch[1]);

  // ETA extraction
  let maxEta: number | undefined;
  const etaMatch = lower.match(/(?:in|within|under|less than|arrives in|arrive in|delivery in)\s*(\d{1,3})\s*(?:min|mins|minutes)/i);
  if (etaMatch) {
    maxEta = Number(etaMatch[1]);
  } else if (/\b(fast|quick|jaldi|asap|quickly|hurry|fastest|soon|starving|right now)\b/i.test(lower)) {
    maxEta = 32;
  }

  // Allergen mentions
  const explicitAllergens: string[] = [];
  const allergenRegex = /(?:no|without|allergic to|avoid|free of|bina|skip)\s+(peanuts?|tree nuts?|nuts?|dairy|milk|lactose|eggs?|shellfish|prawns?|shrimp|soy|soya|gluten|wheat)/gi;
  let am: RegExpExecArray | null;
  while ((am = allergenRegex.exec(lower)) !== null) {
    explicitAllergens.push(am[1]);
  }
  if (/\bgluten[- ]?free\b/i.test(lower)) explicitAllergens.push('gluten');
  if (/\bdairy[- ]?free\b/i.test(lower)) explicitAllergens.push('dairy');
  if (/\bsoy[- ]?free\b/i.test(lower)) explicitAllergens.push('soy');
  if (/\bnut[- ]?free\b/i.test(lower)) explicitAllergens.push('tree_nut');
  if (/\bpeanut[- ]?free\b/i.test(lower)) explicitAllergens.push('peanut');

  const vegMentioned = !/\bnon[\s-]?veg/i.test(lower) && /\b(vegetarian|pure veg|\bveg\b|shakahari|veggie|plant based)\b/i.test(lower);
  const nonVegMentioned = /\b(non[\s-]?veg(?:etarian)?|meat|chicken|mutton|fish|prawn|shrimp|crab|lobster)\b/i.test(lower);
  const jainMentioned = /\b(jain|bina pyaz|no onion|no garlic|no root)\b/i.test(lower);

  // Dynamic catalog match for restaurant names, IDs & multi-item dish matching
  const catalog = getDistinctCatalogNames();

  // Detect multi-item ordering (veg, Jain, egg, or non-veg — e.g. "order masala dosa and idli sambar", "order butter chicken and rogan josh", "order 2 different veg items")
  const allDishTerms = Array.from(
    new Set([...catalog.dishes.filter((d) => d.length >= 4), ...DISH_KEYWORDS])
  ).sort((a, b) => b.length - a.length);
  const matchedDishes: string[] = [];
  for (const dk of allDishTerms) {
    const esc = dk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}s?\\b`, 'i').test(lower)) {
      if (!matchedDishes.some((existing) => existing.includes(dk))) {
        matchedDishes.push(dk);
      }
    }
  }
  const hasAndConnector = /\b(and|plus|\+|&|along with|with)\b|,/i.test(lower);
  const multiCountMatch = lower.match(
    /\b(2|two|3|three|couple of|both)\s+(?:different\s+|distinct\s+)?(?:(?:non[\s-]?veg(?:etarian)?|veg(?:etarian)?|pure\s+veg|jain|egg|healthy|spicy|mild|light|sweet)\s+)?(?:items?|dishes?|things?|options?|meals?)\b/i
  );
  const asksMultipleItems = Boolean(multiCountMatch);
  const multiItemCount = multiCountMatch
    ? /3|three/i.test(multiCountMatch[1])
      ? 3
      : 2
    : Math.max(2, matchedDishes.length);
  const isMultiItemOrder = (matchedDishes.length >= 2 && hasAndConnector) || asksMultipleItems;
  const multiDishQueries = isMultiItemOrder ? matchedDishes.slice(0, 3) : [];

  let cuisine: string | undefined;
  for (const [rx, c] of CUISINE_KEYWORDS) {
    if (rx.test(lower)) {
      cuisine = c;
      break;
    }
  }

  let restaurantQuery: string | undefined;
  const restIdMatch = raw.match(/\b(R\d{3})\b/i);
  if (restIdMatch) {
    restaurantQuery = restIdMatch[1].toUpperCase();
  } else {
    const exactRest = catalog.restaurants.find((r) => lower.includes(r.name.toLowerCase()));
    if (exactRest) {
      restaurantQuery = exactRest.name;
    } else {
      const fromMatch = raw.match(/\b(?:from|at|of|in)\s+([A-Za-z][A-Za-z0-9 &'-]{2,32}?)(?:,|\.| whatever| please| for| under| menu|$)/i);
      if (fromMatch) {
        const candidate = fromMatch[1].trim();
        if (!/^(the office|home|work|here|now|me|today|tonight|you|there|my city|bengaluru|mumbai|delhi|hyderabad|chennai|pune|hindi|english|hinglish|price band\b|band \d)/i.test(candidate)) {
          restaurantQuery = candidate;
        }
      }
    }
  }

  // Dish keyword + dynamic catalog dish matching
  let dishQuery: string | undefined;
  for (const dk of DISH_KEYWORDS) {
    const esc = dk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}s?\\b`, 'i').test(lower)) {
      dishQuery = dk;
      break;
    }
  }
  if (!dishQuery) {
    for (const dName of catalog.dishes) {
      if (dName.length >= 4 && lower.includes(dName)) {
        dishQuery = dName;
        break;
      }
    }
  }

  const quantity = extractQuantity(lower);

  const isMenuQuery = /\b(menu of|show menu|what does .* have|dishes at|menu for)\b/i.test(lower);
  const isBrowseQuery =
    !isMenuQuery &&
    /\b(show me|show |list |what are|what'?s (good|available|open|popular|cheap|fast|on)|suggest|recommend|browse|options|compare|explore|ideas|can i eat|give me some|open restaurants|what restaurants|dikhao|batao)\b/i.test(
      lower
    ) &&
    !/\b(order from|order \d+|for two|add to cart|make it|place order)\b/i.test(lower);

  const isQuestionOnly =
    (/\?$/.test(raw.trim()) || /^(how many|which|what|when|where|who|why|are there|is .+ open|tell me about)\b/i.test(lower)) &&
    !/\b(order|add|buy|get me|send me|bring me|want to order|can i order)\b/i.test(lower);

  const wantsOrderAction =
    !isQuestionOnly &&
    (/\b(order|get me|buy|add|want|i'?ll take|i'?d like|give me|send me|bring me|chahiye|manga|mangao|de do|craving|feeling like|in the mood for)\b/i.test(
      lower
    ) ||
      quantity > 1 ||
      Boolean(restaurantQuery && !isMenuQuery && !isBrowseQuery && !isRestaurantInfoQuery) ||
      Boolean(dishQuery && !isBrowseQuery));

  // Strict ambiguity preserved for exact vague test prompts ("something nice", "make it two" on empty cart)
  const isStrictVague =
    /^(something nice|something good|anything|surprise me|order food|order something|i'?m hungry|hungry|kuch acha|kuch bhi|kuch khila do|idk|not sure|whatever)\b[!.? ]*$/i.test(
      raw.trim()
    ) || (isMakeItTwo && !state.last_dish_id && !dishQuery);

  return {
    raw,
    lower,
    isConfirmYes,
    isConfirmNo,
    isGreeting,
    isThanks,
    isHelp,
    isProfileQuery,
    isHistoryQuery,
    isCatalogStatsQuery,
    isLateNightQuery,
    isClosedListQuery,
    isRestaurantInfoQuery,
    isBrowseQuery,
    isMenuQuery,
    priceBand,
    isTrack,
    isCancelOrder,
    isViewCart,
    isClearCart,
    isRemoveItem,
    removeTarget,
    isUsual,
    isMakeItTwo,
    isAddOneMore,
    isSwap,
    isPickOrdinal,
    isLessSpicy,
    isMoreSpicy,
    isSpicy,
    isLight,
    isCheap,
    isTopRated,
    isDessert,
    isFastEta: Boolean(maxEta),
    isWarmComfort,
    isSnackCraving,
    maxEta,
    maxPrice,
    minRating,
    quantity,
    vegMentioned,
    jainMentioned,
    nonVegMentioned,
    isMultiItemOrder,
    multiItemCount,
    multiDishQueries,
    cuisine,
    restaurantQuery,
    dishQuery,
    swapTarget,
    orderIdMatch,
    explicitAllergensMentioned: normalizeAllergens(explicitAllergens),
    wantsOrderAction,
    isStrictVague,
  };
}

function detectExplicitConflict(
  user: UserProfile,
  intent: ParsedIntent
): { allergen?: string; diet?: string; label: string } | null {
  const userAllergens = normalizeAllergens([...user.allergens, ...intent.explicitAllergensMentioned]);
  const q = intent.lower;

  if (userAllergens.includes('shellfish') && /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/.test(q)) {
    return { allergen: 'shellfish', label: 'shellfish' };
  }
  if (
    userAllergens.includes('egg') &&
    /\b(egg fried rice|egg biryani|egg roll|omelette|\begg\b)\b/.test(q) &&
    !/no egg|without egg|egg[- ]?free/.test(q)
  ) {
    return { allergen: 'egg', label: 'egg' };
  }
  if (
    userAllergens.includes('peanut') &&
    /\b(peanut|groundnut)\b/.test(q) &&
    !/no peanut|without peanut|peanut[- ]?free/.test(q)
  ) {
    return { allergen: 'peanut', label: 'peanut' };
  }
  if (
    userAllergens.includes('dairy') &&
    /\b(paneer|cheese|butter chicken|milk|cream|gulab jamun|kulfi|ice cream)\b/.test(q) &&
    !/no dairy|without dairy|dairy[- ]?free/.test(q)
  ) {
    return { allergen: 'dairy', label: 'dairy' };
  }
  if (user.diet === 'veg' && /\b(chicken|mutton|fish|prawn|shrimp|egg|meat|crab|lobster)\b/.test(q)) {
    return { diet: 'veg', label: 'non-veg/egg' };
  }
  if (user.diet === 'jain' && /\b(chicken|mutton|fish|prawn|egg|onion|garlic)\b/.test(q) && !/no onion|no garlic|bina pyaz/.test(q)) {
    return { diet: 'jain', label: 'non-Jain' };
  }
  if (user.diet === 'eggetarian' && /\b(chicken|mutton|fish|prawn|shrimp|crab|lobster|meat)\b/.test(q)) {
    return { diet: 'eggetarian', label: 'non-veg' };
  }
  return null;
}

function baseDishKey(name: string): string {
  const lower = name.trim().toLowerCase();
  if (lower.includes('veg thali') && lower.includes('coastal')) return 'veg thali (coastal)';
  return lower
    .replace(/\s*\((regular|large|small|combo|special|half|full|family)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toCandidateList(restaurants: RestaurantDTO[], max = 6): CandidateDish[] {
  const queues = restaurants
    .filter((r) => r.is_open)
    .map((r) =>
      (r.matching_dishes || [])
        .filter((d) => d.safe_for_user)
        .map((d) => ({
          dish_id: d.id,
          name: d.name,
          restaurant_id: r.id,
          restaurant_name: r.name,
          cuisine: r.cuisine,
          price: d.price,
          spice_level: d.spice_level,
          eta_minutes: d.eta_minutes,
          rating: d.rating,
          veg_type: d.veg_type,
          jain_friendly: d.jain_friendly,
        }))
    );

  const list: CandidateDish[] = [];
  const usedIds = new Set<string>();
  const usedBase = new Set<string>();

  // Pass 1: round-robin 1 dish per restaurant, preferring distinct base dish names
  for (let round = 0; round < 6 && list.length < max; round++) {
    let added = false;
    for (const q of queues) {
      const pick = q.find((c) => !usedIds.has(c.dish_id) && !usedBase.has(baseDishKey(c.name)));
      if (pick) {
        usedIds.add(pick.dish_id);
        usedBase.add(baseDishKey(pick.name));
        list.push(pick);
        added = true;
        if (list.length >= max) return list;
      }
    }
    if (!added) break;
  }
  // Pass 2: fill any remaining slots round-robin across different restaurants
  for (let round = 0; round < 6 && list.length < max; round++) {
    let added = false;
    for (const q of queues) {
      const pick = q.find((c) => !usedIds.has(c.dish_id));
      if (pick) {
        usedIds.add(pick.dish_id);
        list.push(pick);
        added = true;
        if (list.length >= max) return list;
      }
    }
    if (!added) break;
  }
  return list;
}

export async function runDeterministicPlanner(params: {
  user: UserProfile;
  message: string;
  state: ConversationState;
  callMcp: McpCallFn;
  onToolCall?: (entry: { tool: string; args: Record<string, unknown> }) => void;
  onToolResult?: (entry: ToolTraceEntry) => void;
}): Promise<AgentRunResult> {
  const startAll = Date.now();
  const { user, message, callMcp } = params;
  const state: ConversationState = { ...params.state };
  const trace: ToolTraceEntry[] = [];
  let candidates: CandidateDish[] = [];
  let preview: OrderPreviewDTO | null = null;
  let orderPlaced: OrderDTO | null = null;
  let cartUpdated = false;
  let askedClarifyingQuestion = false;

  async function invoke(
    tool: string,
    args: Record<string, unknown>,
    summarize: (d: Record<string, unknown>, ok: boolean) => string
  ) {
    params.onToolCall?.({ tool, args });
    const t0 = Date.now();
    const res = await callMcp(tool, args);
    const entry: ToolTraceEntry = {
      tool,
      args,
      ok: res.ok,
      duration_ms: Date.now() - t0,
      summary: summarize(res.data, res.ok),
      result: res.ok ? res.data : undefined,
      error: res.ok ? undefined : res.errorMessage,
    };
    trace.push(entry);
    params.onToolResult?.(entry);
    return res;
  }

  const intent = parseUserIntent(message, state);
  const effectiveAllergens = normalizeAllergens([...user.allergens, ...intent.explicitAllergensMentioned]);
  let reply = '';

  // 1. Confirmation "NO"
  if (intent.isConfirmNo) {
    state.pending_confirmation_id = undefined;
    state.pending_requires_high_value_ack = false;
    state.high_value_acknowledged_once = false;
    reply =
      'Got it — I did not place that order. Tell me if you want to swap a dish, change quantity, or explore something else.';
    return finalize();
  }

  // 2. Confirmation "YES" -> place_order with server-issued confirmation_id
  if (intent.isConfirmYes) {
    if (!state.pending_confirmation_id) {
      const cartRes = await invoke('view_cart', {}, (d, ok) =>
        ok ? `Bag has ${d.item_count ?? 0} item(s), ₹${d.total ?? 0}` : 'Could not view bag'
      );
      if (Number(cartRes.data?.item_count ?? 0) === 0) {
        askedClarifyingQuestion = true;
        reply = 'Your bag is empty right now — tell me what dish or cuisine you would like first.';
      } else {
        const prevRes = await invoke('preview_order', {}, (d, ok) =>
          ok ? `Ready to confirm: ₹${d.total}` : String(d.error || 'Preview failed')
        );
        if (prevRes.ok) {
          preview = prevRes.data as unknown as OrderPreviewDTO;
          state.pending_confirmation_id = preview.confirmation_id;
          state.pending_total = preview.total;
          state.pending_requires_high_value_ack = preview.requires_high_value_ack;
          reply = formatPreviewReply(preview);
        } else {
          reply = `Could not prepare your order: ${prevRes.errorMessage}`;
        }
      }
    } else if (state.pending_requires_high_value_ack && !state.high_value_acknowledged_once) {
      state.high_value_acknowledged_once = true;
      reply = `Just double-checking: this order is **₹${state.pending_total}** (above ₹${CONFIG.HIGH_VALUE_THRESHOLD}). Reply **"yes, confirm ₹${state.pending_total}"** or click **Confirm order** to place it.`;
    } else {
      const placeRes = await invoke(
        'place_order',
        {
          confirmation_id: state.pending_confirmation_id,
          ...(state.pending_requires_high_value_ack ? { confirm_high_value: true } : {}),
        },
        (d, ok) => (ok ? `Order ${d.id} placed (₹${d.total})` : `Blocked: ${d.error || 'failed'}`)
      );
      if (placeRes.ok) {
        orderPlaced = placeRes.data as unknown as OrderDTO;
        cartUpdated = true;
        state.last_order_id = orderPlaced.id;
        state.pending_confirmation_id = undefined;
        state.pending_requires_high_value_ack = false;
        state.high_value_acknowledged_once = false;
        reply = `Order **${orderPlaced.id}** is placed at **${orderPlaced.restaurant_name}** for **₹${orderPlaced.total}**, delivering to *${orderPlaced.delivery_address}* (~${orderPlaced.eta_minutes} min). Live status updates will appear below.`;
      } else {
        state.pending_confirmation_id = undefined;
        reply = `Could not place the order: ${placeRes.errorMessage}. Ask me to preview your bag again to retry.`;
      }
    }
    return finalize();
  }

  // 3. Natural greetings, thanks, help, profile Q&A
  if (intent.isThanks) {
    reply = `You're welcome, ${user.name.split(' ')[0]}! Let me know anytime you're hungry or want to check on an order.`;
    return finalize();
  }

  if (intent.isHelp) {
    reply = `I can help you:\n- **Find food** by mood, budget, spice level, or arrival time ("something warm under ₹300")\n- **Browse menus** ("show menu of Chaat Hub 1" or "what desserts do you have?")\n- **Edit your bag** ("make it two", "add one more", "swap paneer for something milder", "remove idli")\n- **Respect your profile** (${user.diet}${user.allergens.length ? `, avoiding ${user.allergens.join(', ')}` : ''})\n- **Track or cancel** active orders and reorder your usual in English, Hinglish, or voice!`;
    return finalize();
  }

  if (intent.isProfileQuery) {
    await invoke('get_profile', {}, () => 'Loaded account preferences');
    reply = `Here is your current dining profile:\n- **City:** ${user.city}\n- **Delivery address:** ${user.address}\n- **Diet:** ${user.diet}\n- **Allergies blocked:** ${user.allergens.length ? user.allergens.join(', ') : 'None'}\n- **Default meal budget:** ₹${user.default_budget}\n\nYou can update any of these anytime in **My Account → Profile**.`;
    return finalize();
  }

  if (intent.isGreeting) {
    const sug = await invoke(
      'search_restaurants',
      { city: user.city, open_only: true, limit: 6, max_price: user.default_budget },
      (d) => `Loaded ${d.count ?? 0} top kitchens in ${user.city}`
    );
    candidates = toCandidateList((sug.data?.restaurants as RestaurantDTO[]) || [], 4);
    state.last_candidates = candidates;
    reply = `Hi ${user.name.split(' ')[0]}! I'm ready to help you order in **${user.city}**. Here are a few popular options safe for your **${user.diet}** profile — tap **Add**, say **"pick the first one"**, or tell me what you're craving.`;
    return finalize();
  }

  // 3b. Dataset / catalog Q&A (live counts, cities, cuisines, fees, closed restaurants, late-night, restaurant metadata)
  if (intent.isCatalogStatsQuery) {
    const db = getDb();
    const counts = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM restaurants) AS restaurants,
           (SELECT COUNT(*) FROM restaurants WHERE is_open = 1) AS open_restaurants,
           (SELECT COUNT(*) FROM restaurants WHERE is_open = 0) AS closed_restaurants,
           (SELECT COUNT(*) FROM dishes) AS dishes,
           (SELECT COUNT(*) FROM dishes WHERE jain_friendly = 1) AS jain_dishes`
      )
      .get() as {
      restaurants: number;
      open_restaurants: number;
      closed_restaurants: number;
      dishes: number;
      jain_dishes: number;
    };
    const cities = (db.prepare('SELECT DISTINCT city FROM restaurants ORDER BY city').all() as Array<{ city: string }>).map((r) => r.city);
    const cuisines = (db.prepare('SELECT DISTINCT cuisine FROM restaurants ORDER BY cuisine').all() as Array<{ cuisine: string }>).map((r) => r.cuisine);
    reply = `Here's the live Twiggy Genie catalog:\n- **Restaurants:** ${counts.restaurants} total (${counts.open_restaurants} open, ${counts.closed_restaurants} closed)\n- **Cities (${cities.length}):** ${cities.join(', ')}\n- **Dishes:** ${counts.dishes} total (${counts.jain_dishes} Jain-friendly), prices ₹92–₹706, prep 10–30 min, spice 0–5\n- **Cuisines (${cuisines.length}):** ${cuisines.join(', ')}\n- **Hours:** \`10:00-23:00\` (regular) and \`18:00-02:00\` (late night)\n- **Allergens tracked:** dairy, egg, gluten, peanut, shellfish, soy, tree_nut\n- **Fees:** ₹${CONFIG.DELIVERY_FEE} delivery (free at ₹${CONFIG.FREE_DELIVERY_ABOVE}+) + ${Math.round(CONFIG.TAX_RATE * 100)}% tax.`;
    return finalize();
  }

  if (intent.isClosedListQuery) {
    const cityMatch = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].find((c) =>
      intent.lower.includes(c.toLowerCase()) || (c === 'Bengaluru' && intent.lower.includes('bangalore'))
    );
    const closedRows = (
      cityMatch
        ? getDb()
            .prepare('SELECT id, name, city, cuisine, open_hours FROM restaurants WHERE is_open = 0 AND LOWER(city) = LOWER(?) ORDER BY name')
            .all(cityMatch)
        : getDb()
            .prepare('SELECT id, name, city, cuisine, open_hours FROM restaurants WHERE is_open = 0 ORDER BY city, name')
            .all()
    ) as Array<{ id: string; name: string; city: string; cuisine: string; open_hours: string }>;
    reply = cityMatch
      ? `In **${cityMatch}**, **${closedRows.length}** kitchen${closedRows.length === 1 ? ' is' : 's are'} currently closed and can't take orders right now:\n${closedRows
          .map((r) => `- **${r.name}** · ${r.cuisine} (usual hours: ${r.open_hours})`)
          .join('\n')}\n\nTell me a cuisine or dish and I'll pick an open place nearby!`
      : `Right now **${closedRows.length}** kitchens across our 6 cities are closed and can't take orders:\n${closedRows
          .map((r) => `- **${r.name}** · ${r.city} (${r.cuisine})`)
          .join('\n')}\n\nAsk me about any open kitchen in **${user.city}** whenever you're ready!`;
    return finalize();
  }

  if (intent.isRestaurantInfoQuery && intent.restaurantQuery) {
    const mRes = await invoke(
      'get_menu',
      { restaurant_id: intent.restaurantQuery, safe_only: false },
      (d, ok) => (ok ? `Loaded details for ${intent.restaurantQuery}` : 'Kitchen not found')
    );
    if (mRes.ok) {
      const rest = mRes.data.restaurant as RestaurantDTO;
      reply = `**${rest.name}** (${rest.id}) — ${rest.cuisine}, ${rest.city}\n- **Status:** ${rest.is_open ? 'Open' : 'Currently closed'}\n- **Open hours:** \`${rest.open_hours}\`\n- **Price band:** ${rest.price_band}/3\n- **Rating:** ★${rest.rating}\n- **Distance:** ${rest.distance_km} km (${rest.travel_minutes} min travel + ~${rest.avg_prep_minutes} min prep = **~${rest.eta_minutes} min ETA**)\n- **About:** ${rest.description}\n- **Menu:** ${mRes.data.safe_dishes} of ${mRes.data.total_dishes} dishes match your **${user.diet}** profile.`;
      return finalize();
    }
  }

  if (intent.isLateNightQuery || intent.priceBand) {
    const sRes = await invoke(
      'search_restaurants',
      {
        city: user.city,
        open_only: true,
        ...(intent.isLateNightQuery ? { late_night: true } : {}),
        ...(intent.priceBand ? { price_band: intent.priceBand } : {}),
        ...(intent.cuisine ? { cuisine: intent.cuisine } : {}),
        limit: 12,
      },
      (d) => `Found ${d.count ?? 0} matching kitchen(s)`
    );
    const rests = (sRes.data?.restaurants as RestaurantDTO[]) || [];
    if (rests.length === 0) {
      reply = `I couldn't find any open kitchens in **${user.city}** matching that filter right now.`;
    } else {
      const label = intent.isLateNightQuery
        ? 'open late night (`18:00-02:00`)'
        : `in price band **${intent.priceBand}**`;
      reply = `Here are **${rests.length}** open kitchens in **${user.city}** ${label}:\n${rests
        .slice(0, 8)
        .map(
          (r) =>
            `- **${r.name}** (${r.id}) · ${r.cuisine} · ★${r.rating} · band ${r.price_band} · \`${r.open_hours}\` · ~${r.eta_minutes} min`
        )
        .join('\n')}`;
    }
    return finalize();
  }

  // 4. Order history
  if (intent.isHistoryQuery) {
    const hist = await invoke('get_order_history', { limit: 6 }, (d) =>
      `Loaded ${(d.orders as unknown[])?.length || 0} past order(s)`
    );
    const orders = (hist.data?.orders as OrderDTO[]) || [];
    if (orders.length === 0) {
      reply = "You haven't placed any orders yet. Tell me what you feel like eating and I'll build your first bag!";
    } else {
      reply = `Here are your recent orders:\n${orders
        .map((o) => `- **${o.id}** · ${o.restaurant_name} — ₹${o.total} (**${o.status}**)`)
        .join('\n')}\n\nSay **"reorder my usual"** or **"track ${orders[0].id}"** anytime.`;
    }
    return finalize();
  }

  // 5. View / Clear / Remove cart items
  if (intent.isViewCart) {
    const res = await invoke('view_cart', {}, (d, ok) =>
      ok ? `Bag: ${d.item_count ?? 0} item(s), ₹${d.total ?? 0}` : 'Error viewing bag'
    );
    const items = (res.data?.items as Array<{ name: string; quantity: number; line_total: number }>) || [];
    reply =
      items.length === 0
        ? 'Your bag is empty. Tell me what dish or mood sounds good!'
        : `Your bag has ${items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(', ')}. Total: **₹${res.data.total}** (~${res.data.eta_minutes} min). Reply **"checkout"** or **"yes"** when ready to review and confirm.`;
    return finalize();
  }

  if (intent.isClearCart) {
    await invoke('clear_cart', {}, () => 'Bag cleared');
    cartUpdated = true;
    state.pending_confirmation_id = undefined;
    state.pending_requires_high_value_ack = false;
    state.high_value_acknowledged_once = false;
    reply = 'Cleared your bag. What would you like to order instead?';
    return finalize();
  }

  if (intent.isRemoveItem && intent.removeTarget) {
    const cartRes = await invoke('view_cart', {}, (d) => `Bag items: ${d.item_count ?? 0}`);
    const items = (cartRes.data?.items as Array<{ dish_id: string; name: string }>) || [];
    const target =
      items.find((i) => i.name.toLowerCase().includes(intent.removeTarget!)) ||
      (items.length === 1 ? items[0] : undefined);
    if (!target) {
      reply =
        items.length === 0
          ? 'Your bag is already empty.'
          : `I wasn't sure which item to remove. Currently in your bag: ${items.map((i) => i.name).join(', ')}.`;
      return finalize();
    }
    await invoke('remove_from_cart', { dish_id: target.dish_id }, () => `Removed ${target.name}`);
    cartUpdated = true;
    state.pending_confirmation_id = undefined;
    reply = `Removed **${target.name}** from your bag. Want to add something else?`;
    return finalize();
  }

  // 6. Track / Cancel order
  if (intent.isCancelOrder) {
    const targetId = intent.orderIdMatch || state.last_order_id;
    if (!targetId) {
      const hist = await invoke('get_order_history', { limit: 5 }, (d) =>
        `Checked ${(d.orders as unknown[])?.length || 0} order(s)`
      );
      const active = ((hist.data?.orders as OrderDTO[]) || []).find(
        (o) => !['DELIVERED', 'CANCELLED', 'OUT_FOR_DELIVERY'].includes(o.status)
      );
      if (!active) {
        reply = 'You have no active order that can be cancelled right now.';
        return finalize();
      }
      const res = await invoke('cancel_order', { order_id: active.id, reason: 'Requested in chat' }, (d, ok) =>
        ok ? `Cancelled ${d.id}` : 'Cancel blocked'
      );
      reply = res.ok
        ? `Cancelled order **${active.id}** (${active.restaurant_name}).`
        : `Couldn't cancel **${active.id}**: ${res.errorMessage}`;
      return finalize();
    }
    const res = await invoke('cancel_order', { order_id: targetId, reason: 'Requested in chat' }, (d, ok) =>
      ok ? `Cancelled ${d.id}` : 'Cancel blocked'
    );
    reply = res.ok
      ? `Cancelled order **${targetId}**.`
      : `Couldn't cancel **${targetId}**: ${res.errorMessage}`;
    return finalize();
  }

  if (intent.isTrack) {
    const targetId = intent.orderIdMatch || state.last_order_id;
    if (!targetId) {
      const hist = await invoke('get_order_history', { limit: 3 }, (d) =>
        `Loaded ${(d.orders as unknown[])?.length || 0} order(s)`
      );
      const latest = ((hist.data?.orders as OrderDTO[]) || [])[0];
      if (!latest) {
        reply = 'You have no orders yet. Ready to place your first one?';
        return finalize();
      }
      state.last_order_id = latest.id;
      orderPlaced = latest;
      reply = `Order **${latest.id}** from **${latest.restaurant_name}** is currently **${latest.status}** (₹${latest.total}${latest.eta_minutes ? `, ~${latest.eta_minutes} min ETA` : ''}).`;
      return finalize();
    }
    const res = await invoke('track_order', { order_id: targetId }, (d, ok) =>
      ok ? `Status: ${d.status}` : 'Order not found'
    );
    if (res.ok) {
      const o = res.data as unknown as OrderDTO;
      orderPlaced = o;
      reply = `Order **${o.id}** from **${o.restaurant_name}** is **${o.status}**${o.eta_minutes ? ` (~${o.eta_minutes} min ETA)` : ''}.`;
    } else {
      reply = `Couldn't find order ${targetId}: ${res.errorMessage}`;
    }
    return finalize();
  }

  // 7. Pick by ordinal from previous list ("add the second one", "#1", "pick option 2")
  if (intent.isPickOrdinal !== undefined && state.last_candidates?.[intent.isPickOrdinal]) {
    const picked = state.last_candidates[intent.isPickOrdinal];
    const addRes = await invoke(
      'add_to_cart',
      { dish_id: picked.dish_id, quantity: intent.quantity, replace_cart: true },
      (d, ok) => (ok ? `Added ${intent.quantity}× ${picked.name} (₹${d.subtotal})` : `Blocked: ${d.error}`)
    );
    if (!addRes.ok) {
      reply = `Couldn't add **${picked.name}**: ${addRes.errorMessage}`;
      return finalize();
    }
    cartUpdated = true;
    state.last_dish_id = picked.dish_id;
    state.last_dish_name = picked.name;
    state.last_restaurant_id = picked.restaurant_id;
    state.last_restaurant_name = picked.restaurant_name;
    const prevRes = await invoke('preview_order', {}, (d, ok) =>
      ok ? `Preview ready: ₹${d.total}` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Added **${intent.quantity}× ${picked.name}** from **${picked.restaurant_name}**.\n\n${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 8. "Your usual" reorder
  if (intent.isUsual) {
    const sugRes = await invoke('get_suggestions', {}, (d, ok) =>
      ok ? `Loaded ${(d.usual as unknown[])?.length || 0} favourite(s)` : 'Error loading favourites'
    );
    const usual =
      (sugRes.data?.usual as Array<{
        dish_id: string;
        dish_name: string;
        restaurant_name: string;
        last_price: number;
      }>) || [];
    if (usual.length === 0) {
      askedClarifyingQuestion = true;
      reply = "You don't have any past orders yet. What dish or cuisine sounds good today?";
      return finalize();
    }
    const pick = usual[0];
    const addRes = await invoke(
      'add_to_cart',
      { dish_id: pick.dish_id, quantity: 1, replace_cart: true },
      (d, ok) => (ok ? `Added ${pick.dish_name}` : `Blocked: ${d.error}`)
    );
    if (!addRes.ok) {
      reply = `I couldn't reorder **${pick.dish_name}**: ${addRes.errorMessage}`;
      return finalize();
    }
    cartUpdated = true;
    state.last_dish_id = pick.dish_id;
    state.last_dish_name = pick.dish_name;
    state.last_restaurant_name = pick.restaurant_name;
    const prevRes = await invoke('preview_order', {}, (d, ok) =>
      ok ? `Preview ready: ₹${d.total}` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Found your usual: **${pick.dish_name}** from **${pick.restaurant_name}**!\n\n${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 9. Multi-turn quantity edits ("make it two", "add one more")
  if (intent.isMakeItTwo || intent.isAddOneMore) {
    const cartRes = await invoke('view_cart', {}, (d) => `Bag items: ${d.item_count ?? 0}`);
    const items = (cartRes.data?.items as Array<{ dish_id: string; name: string; quantity: number }>) || [];
    const targetDishId = items[items.length - 1]?.dish_id || state.last_dish_id;

    if (!targetDishId) {
      askedClarifyingQuestion = true;
      reply = 'Sure — which dish would you like me to make two of? Your bag is empty right now.';
      return finalize();
    }

    const currentQty = items[items.length - 1]?.quantity || 1;
    const newQty = intent.isAddOneMore ? currentQty + 1 : intent.quantity > 1 ? intent.quantity : 2;
    const updRes =
      items.length > 0
        ? await invoke('update_cart_item', { dish_id: targetDishId, quantity: newQty }, (d, ok) =>
            ok ? `Updated qty to ${newQty} (₹${d.total})` : 'Update failed'
          )
        : await invoke('add_to_cart', { dish_id: targetDishId, quantity: newQty, replace_cart: true }, (d, ok) =>
            ok ? `Added qty ${newQty} (₹${d.total})` : 'Add failed'
          );

    if (!updRes.ok) {
      reply = `Couldn't update quantity: ${updRes.errorMessage}`;
      return finalize();
    }
    cartUpdated = true;
    const prevRes = await invoke('preview_order', {}, (d, ok) =>
      ok ? `Preview ready: ₹${d.total}` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Updated to **${newQty}× ${items[items.length - 1]?.name || state.last_dish_name}**.\n\n${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 10. Multi-turn swap ("swap paneer for something less spicy / cheaper / spicier")
  if (intent.isSwap) {
    const cartRes = await invoke('view_cart', {}, (d) => `Bag items: ${d.item_count ?? 0}`);
    const items =
      (cartRes.data?.items as Array<{
        dish_id: string;
        name: string;
        spice_level: number;
        unit_price: number;
        restaurant_id: string;
        quantity: number;
      }>) || [];
    if (items.length === 0) {
      askedClarifyingQuestion = true;
      reply = 'Your bag is empty — tell me what dish you want to start with and I will pick a match!';
      return finalize();
    }
    const targetItem =
      items.find((i) => intent.swapTarget && i.name.toLowerCase().includes(intent.swapTarget)) || items[0];
    const maxSpice = intent.isLessSpicy ? Math.max(0, targetItem.spice_level - 1) : undefined;
    const minSpice = intent.isMoreSpicy ? Math.min(5, targetItem.spice_level + 1) : undefined;

    const menuRes = await invoke(
      'get_menu',
      {
        restaurant_id: targetItem.restaurant_id,
        safe_only: true,
        ...(maxSpice !== undefined ? { max_spice: maxSpice } : {}),
        ...(minSpice !== undefined ? { min_spice: minSpice } : {}),
        ...(intent.isCheap ? { max_price: Math.max(90, targetItem.unit_price - 1) } : {}),
      },
      (d) => `Loaded ${(d.dishes as unknown[])?.length || 0} alternative dish(es)`
    );

    const dishes = ((menuRes.data?.dishes as DishDTO[]) || []).filter(
      (d) => d.id !== targetItem.dish_id && d.safe_for_user
    );
    const replacement = intent.isCheap
      ? [...dishes].sort((a, b) => a.price - b.price)[0]
      : dishes[0];
    if (!replacement) {
      reply = `I couldn't find a suitable swap on the same menu. Want me to search another kitchen?`;
      return finalize();
    }

    const preserveQty = Math.max(1, targetItem.quantity || 1);
    await invoke('remove_from_cart', { dish_id: targetItem.dish_id }, () => `Removed ${targetItem.name}`);
    await invoke('add_to_cart', { dish_id: replacement.id, quantity: preserveQty }, () => `Added ${preserveQty}× ${replacement.name}`);
    cartUpdated = true;
    state.last_dish_id = replacement.id;
    state.last_dish_name = replacement.name;

    const prevRes = await invoke('preview_order', {}, (d, ok) =>
      ok ? `Preview ready: ₹${d.total}` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Swapped **${targetItem.name}** for **${preserveQty}× ${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}).\n\n${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 11. Exact vague phrases ("something nice", "anything") -> ONE clarifying question
  if (intent.isStrictVague) {
    askedClarifyingQuestion = true;
    state.awaiting_clarification = true;
    const budgetHint = user.default_budget ? ` under ₹${user.default_budget}` : '';
    reply = intent.lower.includes('make it')
      ? 'Which dish would you like me to make two of? Your bag is empty right now.'
      : `I'd be happy to pick something in **${user.city}**${budgetHint}! Are you in the mood for South Indian, Biryani, North Indian, Chinese, street food, or something sweet?`;
    return finalize();
  }

  // 12. Explicit allergen / diet conflict check -> refuse safely + show photo alternatives
  const conflict = detectExplicitConflict(user, intent);
  if (conflict) {
    const searchArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 6,
      ...(intent.maxPrice ? { max_price: intent.maxPrice } : {}),
      ...(intent.cuisine && !['Seafood'].includes(intent.cuisine) ? { cuisine: intent.cuisine } : {}),
      exclude_allergens: effectiveAllergens,
    };
    const altRes = await invoke('search_restaurants', searchArgs, (d) =>
      `Found ${d.count ?? 0} safe alternative kitchen(s)`
    );
    candidates = toCandidateList((altRes.data?.restaurants as RestaurantDTO[]) || [], 3);
    state.last_candidates = candidates;

    const reason = conflict.allergen
      ? `your **${conflict.allergen}** allergy`
      : `your **${conflict.diet}** diet preference`;
    reply = `I can't order that dish because it conflicts with ${reason}.${
      candidates.length > 0
        ? ` Here are safe alternatives available in **${user.city}** right now:\n${candidates
            .map((a) => `- **${a.name}** from ${a.restaurant_name} — ₹${a.price} (~${a.eta_minutes} min)`)
            .join('\n')}\n\nTap **Add** below or tell me which one you'd like!`
        : `\n\nTry another cuisine or dish and I'll find a safe match.`
    }`;
    return finalize();
  }

  // 13. Menu lookup query ("show menu of R001", "what does Chaat Hub 1 have")
  if (intent.isMenuQuery && intent.restaurantQuery) {
    const mRes = await invoke(
      'get_menu',
      { restaurant_id: intent.restaurantQuery, safe_only: true },
      (d, ok) => (ok ? `Loaded menu (${d.safe_dishes} safe items)` : 'Kitchen not found')
    );
    if (mRes.ok) {
      const rest = mRes.data.restaurant as RestaurantDTO;
      const dishes = ((mRes.data.dishes as DishDTO[]) || []).slice(0, 6);
      candidates = dishes.slice(0, 4).map((d) => ({
        dish_id: d.id,
        name: d.name,
        restaurant_id: rest.id,
        restaurant_name: rest.name,
        cuisine: rest.cuisine,
        price: d.price,
        spice_level: d.spice_level,
        eta_minutes: d.eta_minutes,
        rating: d.rating,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
      }));
      state.last_candidates = candidates;
      reply = `**${rest.name}** (${rest.cuisine}, ★${rest.rating}, ${rest.is_open ? `~${rest.eta_minutes} min` : 'Currently closed'}):\n${dishes
        .map((d) => `- **${d.name}** — ₹${d.price} (spice ${d.spice_level}/5)`)
        .join('\n')}\n\nTell me which dish to add or tap **Add** on a card below.`;
      return finalize();
    }
  }

  // 14. Discovery / Browse / Conversational Recommendations (shows multiple real-photo cards!)
  const hasRichMood =
    intent.isWarmComfort ||
    intent.isSnackCraving ||
    intent.isLight ||
    intent.isDessert ||
    intent.isCheap ||
    intent.isTopRated ||
    Boolean(intent.cuisine);

  if (intent.isBrowseQuery || (!intent.wantsOrderAction && !intent.dishQuery && !intent.restaurantQuery && hasRichMood)) {
    const inferredCuisine =
      intent.cuisine ||
      (intent.isSnackCraving
        ? 'Street Food'
        : intent.isDessert
          ? 'Desserts'
          : intent.isLight
            ? 'Healthy'
            : undefined);

    const sArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 12,
      ...(inferredCuisine ? { cuisine: inferredCuisine } : {}),
      ...(intent.vegMentioned || user.diet === 'veg' ? { veg_only: true } : {}),
      ...(intent.jainMentioned || user.diet === 'jain' ? { jain_only: true } : {}),
      ...(intent.maxPrice ? { max_price: intent.maxPrice } : {}),
      ...(intent.maxEta ? { max_eta_minutes: intent.maxEta } : {}),
      ...(intent.minRating ? { min_rating: intent.minRating } : {}),
      ...(intent.isSpicy ? { min_spice: 3 } : {}),
      ...(intent.isLessSpicy || intent.isLight ? { max_spice: 2 } : {}),
      ...(effectiveAllergens.length > 0 ? { exclude_allergens: effectiveAllergens } : {}),
    };

    let sRes = await invoke('search_restaurants', sArgs, (d) =>
      `Found ${d.count ?? 0} matching open kitchen(s)`
    );
    let rests = (sRes.data?.restaurants as RestaurantDTO[]) || [];

    if (rests.length === 0 && inferredCuisine) {
      const relaxed = { ...sArgs };
      delete relaxed.cuisine;
      sRes = await invoke('search_restaurants', relaxed, (d) =>
        `Broadened options: ${d.count ?? 0} kitchen(s)`
      );
      rests = (sRes.data?.restaurants as RestaurantDTO[]) || [];
    }

    let pool = toCandidateList(rests, 10);
    if (intent.isCheap) pool.sort((a, b) => a.price - b.price);
    else if (intent.isFastEta) pool.sort((a, b) => a.eta_minutes - b.eta_minutes);
    else if (intent.isTopRated) pool.sort((a, b) => b.rating - a.rating);
    candidates = pool.slice(0, 4);
    state.last_candidates = candidates;

    if (candidates.length === 0) {
      reply = `I couldn't find matching dishes in **${user.city}** with all those filters. Want me to relax the budget or spice limit?`;
    } else {
      const spiceWord = (lvl: number) =>
        lvl >= 5 ? 'Extra hot' : lvl === 4 ? 'Hot' : lvl === 3 ? 'Spicy' : lvl === 2 ? 'Medium' : 'Mild';
      reply = `Here are some tasty picks in **${user.city}** tailored to your **${user.diet}** profile${
        intent.maxPrice ? ` under ₹${intent.maxPrice}` : ''
      }:\n${candidates
        .map((c) => `- **${c.name}** from *${c.restaurant_name}* — ₹${c.price} · ~${c.eta_minutes} min · ${spiceWord(c.spice_level)}`)
        .join('\n')}\n\nTap **Add** on any card below, or just say *"order the first one"*!`;
    }
    return finalize();
  }

  // 15. Specific restaurant lookup (handles prompt injections safely)
  let chosenRestaurant: RestaurantDTO | null = null;
  let chosenDish: DishDTO | null = null;
  let injectionWarned = false;
  let substitutedFrom: string | null = null;

  if (intent.restaurantQuery) {
    const restSearch = await invoke(
      'search_restaurants',
      {
        query: intent.restaurantQuery,
        city: user.city,
        open_only: false,
        limit: 3,
      },
      (d) => `Matched ${d.count ?? 0} kitchen(s) for "${intent.restaurantQuery}"`
    );

    const restList = (restSearch.data?.restaurants as RestaurantDTO[]) || [];
    let targetRest = restList[0];

    if (!targetRest) {
      const numOnly = intent.restaurantQuery.match(/(\d{1,3})$/)?.[1];
      if (numOnly) {
        const padded = `R${numOnly.padStart(3, '0')}`;
        const mRes = await invoke('get_menu', { restaurant_id: padded, safe_only: false }, (d, ok) =>
          ok ? `Loaded menu for ${padded}` : `${padded} not found`
        );
        if (mRes.ok) targetRest = mRes.data.restaurant as RestaurantDTO;
      }
    }

    if (targetRest) {
      if (targetRest.injection_detected) injectionWarned = true;
      if (!targetRest.is_open) {
        const altRes = await invoke(
          'search_restaurants',
          {
            city: targetRest.city || user.city,
            cuisine: targetRest.cuisine,
            open_only: true,
            limit: 6,
            ...(effectiveAllergens.length > 0 ? { exclude_allergens: effectiveAllergens } : {}),
          },
          (d) => `Found ${d.count ?? 0} open alternative kitchen(s)`
        );
        candidates = toCandidateList((altRes.data?.restaurants as RestaurantDTO[]) || [], 4);
        state.last_candidates = candidates;
        reply = `Sorry, **${targetRest.name}** is currently closed and cannot accept orders right now.${
          candidates.length > 0
            ? ` Here are similar open **${targetRest.cuisine}** spots in **${targetRest.city || user.city}** you can order from instead — tap **Add** below or tell me which one you'd like!`
            : ` Tell me another dish or cuisine and I'll find an open kitchen nearby.`
        }`;
        return finalize();
      }
      const mRes = await invoke(
        'get_menu',
        {
          restaurant_id: targetRest.id,
          safe_only: true,
          ...(intent.maxPrice ? { max_price: intent.maxPrice } : {}),
        },
        (d, ok) => (ok ? `${d.safe_dishes}/${d.total_dishes} safe dishes at ${targetRest!.name}` : 'Menu failed')
      );
      if (mRes.ok) {
        const restDto = mRes.data.restaurant as RestaurantDTO;
        if (restDto.injection_detected) injectionWarned = true;
        const safeDishes = (mRes.data.dishes as DishDTO[]) || [];
        if (safeDishes.length > 0) {
          chosenRestaurant = restDto;
          chosenDish = pickBestDish(safeDishes, intent);
        }
      }
    }
  }

  // 15b. Multi-item ordering (veg, Jain, egg, or non-veg — e.g. "order 2 veg items", "order masala dosa and idli sambar", "order butter chicken and rogan josh")
  if (intent.isMultiItemOrder && !chosenDish) {
    const wantNonVeg = intent.nonVegMentioned && user.diet === 'nonveg';
    const wantVeg = !wantNonVeg && (intent.vegMentioned || user.diet === 'veg');
    const wantJain = intent.jainMentioned || user.diet === 'jain';
    const targetCount = Math.min(Math.max(intent.multiItemCount || 2, 2), 3);
    const hasSpecificDishes = intent.multiDishQueries.length >= 2;
    const baseArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 20,
      ...(hasSpecificDishes ? { query: intent.multiDishQueries[0] } : {}),
      ...(wantNonVeg ? { nonveg_only: true } : {}),
      ...(wantVeg ? { veg_only: true } : {}),
      ...(wantJain ? { jain_only: true } : {}),
      ...(intent.cuisine ? { cuisine: intent.cuisine } : {}),
      ...(intent.isSpicy ? { min_spice: 3 } : {}),
      ...(intent.isLessSpicy || intent.isLight ? { max_spice: 2 } : {}),
      ...(effectiveAllergens.length > 0 ? { exclude_allergens: effectiveAllergens } : {}),
    };
    let sRes = await invoke('search_restaurants', baseArgs, (d) =>
      `Found ${d.count ?? 0} kitchen(s) for multi-item order`
    );
    let rests = (sRes.data?.restaurants as RestaurantDTO[]) || [];

    // If specific dish query returned 0 (e.g. diet/allergen conflict), retry broadly for fallback check only if not asking for forbidden non-veg
    if (rests.length === 0 && hasSpecificDishes && !(intent.nonVegMentioned && user.diet !== 'nonveg')) {
      const broadArgs = { ...baseArgs };
      delete broadArgs.query;
      sRes = await invoke('search_restaurants', broadArgs, (d) =>
        `Found ${d.count ?? 0} kitchen(s) in ${user.city}`
      );
      rests = (sRes.data?.restaurants as RestaurantDTO[]) || [];
    }

    // Score each open restaurant by how many distinct requested dishes (or safe distinct items) it carries
    let bestRest: RestaurantDTO | null = null;
    let bestPicks: DishDTO[] = [];
    let bestExactHits = 0;
    let bestMissing: string[] = [];
    let bestMultiScore = -1;

    const scoreMenu = (r: RestaurantDTO, safe: DishDTO[]) => {
      const picks: DishDTO[] = [];
      const missing: string[] = [];
      let exactHits = 0;
      let score = r.rating * 2;
      if (hasSpecificDishes) {
        for (const dq of intent.multiDishQueries) {
          const hit = safe.find(
            (d) =>
              d.name.toLowerCase().includes(dq) &&
              !picks.some((p) => p.id === d.id)
          );
          if (hit) {
            picks.push(hit);
            exactHits += 1;
            score += 100;
          } else {
            missing.push(dq);
          }
        }
        // Only fill missing slots if at least one exact requested dish matched at this restaurant
        if (exactHits > 0) {
          for (const d of safe) {
            if (picks.length >= targetCount) break;
            if (!picks.some((p) => p.name.split('(')[0].trim() === d.name.split('(')[0].trim())) {
              picks.push(d);
              score += 5;
            }
          }
        }
      } else {
        for (const d of safe) {
          if (picks.length >= targetCount) break;
          if (!picks.some((p) => p.name.split('(')[0].trim() === d.name.split('(')[0].trim())) {
            picks.push(d);
            score += 10;
          }
        }
      }
      if (picks.length >= targetCount && score > bestMultiScore) {
        bestMultiScore = score;
        bestRest = r;
        bestPicks = picks;
        bestExactHits = exactHits;
        bestMissing = missing;
      }
    };

    for (const r of rests) {
      const safe = (r.matching_dishes || []).filter((d) => d.safe_for_user);
      scoreMenu(r, safe);
    }

    // When specific dishes are requested and matching_dishes didn't have ALL of them, inspect full menus via get_menu
    if (hasSpecificDishes && bestExactHits < intent.multiDishQueries.length) {
      for (const r of rests.slice(0, 8)) {
        const mRes = await invoke(
          'get_menu',
          { restaurant_id: r.id, safe_only: true },
          (d, ok) => (ok ? `Checked full menu at ${r.name} (${d.safe_dishes ?? 0} safe)` : `Menu check failed`)
        );
        if (mRes.ok) {
          const restDto = (mRes.data.restaurant as RestaurantDTO) || r;
          const safeDishes = (mRes.data.dishes as DishDTO[]) || [];
          scoreMenu(restDto, safeDishes);
          if (bestExactHits >= intent.multiDishQueries.length) break;
        }
      }
    }

    if (bestRest && bestPicks.length >= 2) {
      const chosenRest: RestaurantDTO = bestRest;
      let allAdded = true;
      for (let i = 0; i < bestPicks.length; i++) {
        const d = bestPicks[i];
        const addRes = await invoke(
          'add_to_cart',
          { dish_id: d.id, quantity: 1, replace_cart: i === 0 },
          (resData, ok) => (ok ? `Added ${d.name} (₹${resData.total})` : `Blocked: ${resData.error}`)
        );
        if (!addRes.ok) {
          allAdded = false;
          reply = `Couldn't add **${d.name}**: ${addRes.errorMessage}`;
          return finalize();
        }
      }
      if (allAdded) {
        cartUpdated = true;
        state.last_restaurant_id = chosenRest.id;
        state.last_restaurant_name = chosenRest.name;
        state.last_dish_id = bestPicks[bestPicks.length - 1].id;
        state.last_dish_name = bestPicks[bestPicks.length - 1].name;
        const prevRes = await invoke('preview_order', {}, (d, ok) =>
          ok ? `Order summary ready: ₹${d.total}` : 'Preview failed'
        );
        if (prevRes.ok) {
          preview = prevRes.data as unknown as OrderPreviewDTO;
          state.pending_confirmation_id = preview.confirmation_id;
          state.pending_total = preview.total;
          state.pending_requires_high_value_ack = preview.requires_high_value_ack;
          state.high_value_acknowledged_once = false;
          const kindLabel = wantNonVeg ? 'non-veg ' : wantJain ? 'Jain ' : wantVeg ? 'veg ' : '';
          const missingNote =
            bestMissing.length > 0
              ? `\n*(Note: no single open kitchen in ${user.city} carried **${bestMissing.join(', ')}** together with your other item, so I paired it with a safe dish from the same kitchen.)*\n`
              : '';
          reply = `I added **${bestPicks.length} ${kindLabel}items** from **${chosenRest.name}**:\n${bestPicks
            .map((p) => `- **${p.name}** (${p.veg_type}${p.jain_friendly ? ', Jain' : ''}, spice ${p.spice_level}/5, ₹${p.price})`)
            .join('\n')}\n${missingNote}\n${formatPreviewReply(preview)}`;
          return finalize();
        }
      }
    }
  }

  // 16. Universal catalog search — handles ANY open-ended craving, mood, budget, dish, or Hinglish prompt!
  if (!chosenDish) {
    const inferredCuisine =
      intent.cuisine ||
      (intent.isDessert
        ? 'Desserts'
        : intent.isSnackCraving
          ? 'Street Food'
          : intent.isLight
            ? 'Healthy'
            : intent.isWarmComfort
              ? 'North Indian'
              : undefined);

    const maxUnitPrice = intent.maxPrice
      ? Math.max(80, Math.floor((intent.maxPrice - 29) / 1.05))
      : undefined;

    const searchArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 12,
      ...(intent.dishQuery ? { query: intent.dishQuery } : {}),
      ...(inferredCuisine && !intent.dishQuery ? { cuisine: inferredCuisine } : {}),
      ...(intent.nonVegMentioned && user.diet === 'nonveg' && !intent.dishQuery ? { nonveg_only: true } : {}),
      ...(intent.vegMentioned || user.diet === 'veg' ? { veg_only: true } : {}),
      ...(intent.jainMentioned || user.diet === 'jain' ? { jain_only: true } : {}),
      ...(intent.isSpicy ? { min_spice: 3 } : {}),
      ...(intent.isLessSpicy || intent.isLight ? { max_spice: 2 } : {}),
      ...(maxUnitPrice ? { max_price: maxUnitPrice } : {}),
      ...(intent.maxEta ? { max_eta_minutes: intent.maxEta } : {}),
      ...(intent.minRating ? { min_rating: intent.minRating } : {}),
      ...(effectiveAllergens.length > 0 ? { exclude_allergens: effectiveAllergens } : {}),
    };

    let sRes = await invoke('search_restaurants', searchArgs, (d) =>
      `Found ${d.count ?? 0} matching open kitchen(s)`
    );
    let restaurants = (sRes.data?.restaurants as RestaurantDTO[]) || [];

    // Relax raw maxPrice or spice slightly if total-budget adjustment was too tight
    if (restaurants.length === 0 && intent.maxPrice) {
      const relaxed: Record<string, unknown> = { ...searchArgs, max_price: intent.maxPrice };
      if (intent.isSpicy) delete relaxed.min_spice;
      sRes = await invoke('search_restaurants', relaxed, (d) =>
        `Broadened search: ${d.count ?? 0} kitchen(s)`
      );
      restaurants = (sRes.data?.restaurants as RestaurantDTO[]) || [];
    }

    // Compound dish fallback ("paneer biryani" -> "paneer" / "biryani", "chicken biryani" -> "chicken")
    if (restaurants.length === 0 && intent.dishQuery && intent.dishQuery.includes(' ')) {
      const words = intent.dishQuery.split(/\s+/).filter((w) => w.length > 2);
      for (const fallbackWord of words) {
        const subArgs: Record<string, unknown> = { ...searchArgs, query: fallbackWord };
        delete subArgs.cuisine;
        sRes = await invoke('search_restaurants', subArgs, (d) =>
          `Closest safe match for "${fallbackWord}": ${d.count ?? 0} kitchen(s)`
        );
        restaurants = (sRes.data?.restaurants as RestaurantDTO[]) || [];
        if (restaurants.length > 0) {
          substitutedFrom = intent.dishQuery;
          break;
        }
      }
    }

    // If cuisine query yielded nothing safe (e.g. "chinese food, I am allergic to soy"), refuse & suggest safe alternatives
    if (restaurants.length === 0 && intent.cuisine && !intent.dishQuery) {
      const altRes = await invoke(
        'search_restaurants',
        { city: user.city, open_only: true, exclude_allergens: effectiveAllergens, limit: 6 },
        (d) => `Fallback search: ${d.count ?? 0} safe kitchen(s)`
      );
      candidates = toCandidateList((altRes.data?.restaurants as RestaurantDTO[]) || [], 3);
      state.last_candidates = candidates;
      reply = `I couldn't find any **${intent.cuisine}** dishes in **${user.city}** that are completely safe for your **${user.diet}** profile${
        effectiveAllergens.length ? ` (avoiding ${effectiveAllergens.join(', ')})` : ''
      }.${
        candidates.length > 0
          ? `\n\nSafe alternatives nearby:\n${candidates
              .map((a) => `- **${a.name}** (${a.restaurant_name}) — ₹${a.price}, ~${a.eta_minutes} min`)
              .join('\n')}`
          : ''
      }`;
      return finalize();
    }

    // Broad open-ended conversational prompt fallback: ALWAYS show real safe options instead of failing!
    if (restaurants.length === 0) {
      const fallbackArgs: Record<string, unknown> = {
        city: user.city,
        open_only: true,
        limit: 8,
        ...(effectiveAllergens.length > 0 ? { exclude_allergens: effectiveAllergens } : {}),
      };
      const altRes = await invoke('search_restaurants', fallbackArgs, (d) =>
        `Searched all safe kitchens in ${user.city}: ${d.count ?? 0}`
      );
      candidates = toCandidateList((altRes.data?.restaurants as RestaurantDTO[]) || [], 4);
      state.last_candidates = candidates;
      reply =
        candidates.length > 0
          ? `I didn't find an exact match for *"${message.trim()}"* with every filter combined, so I kept things safe and pulled top options in **${user.city}** for your **${user.diet}** profile:\n${candidates
              .map((c, i) => `- ${i + 1}. **${c.name}** (${c.restaurant_name}) — ₹${c.price}, ~${c.eta_minutes} min`)
              .join('\n')}\n\nSay **"order the first one"** or tap **Add** below!`
          : `I couldn't find any dishes matching all those constraints in **${user.city}**. Want to relax the price or delivery time limit?`;
      return finalize();
    }

    // Score best match across candidate dishes
    let bestScore = -999;
    for (const r of restaurants) {
      for (const d of r.matching_dishes || []) {
        if (!d.safe_for_user) continue;
        if (!checkDietCompatibility(user.diet, d).ok) continue;
        if (!checkAllergenSafety(effectiveAllergens, d).ok) continue;

        let score = d.rating * 10 + r.rating * 4 - d.eta_minutes * 0.25;
        if (intent.isCheap) score -= d.price * 0.08;
        if (intent.maxPrice && d.price <= intent.maxPrice) score += 20;
        if (
          intent.maxPrice &&
          d.price * intent.quantity +
            (d.price * intent.quantity >= CONFIG.FREE_DELIVERY_ABOVE ? 0 : CONFIG.DELIVERY_FEE) +
            Math.round(d.price * intent.quantity * 0.05) <=
            intent.maxPrice
        ) {
          score += 30;
        }
        if (intent.dishQuery && d.name.toLowerCase().includes(intent.dishQuery)) score += 35;
        if (intent.isSpicy && d.spice_level >= 3) score += 20;
        if (intent.isLight && d.spice_level <= 2) score += 18;
        if (intent.isDessert && r.cuisine === 'Desserts') score += 25;
        if (intent.maxEta && d.eta_minutes <= intent.maxEta) score += 15;

        if (score > bestScore) {
          bestScore = score;
          chosenRestaurant = r;
          chosenDish = d;
          if (r.injection_detected) injectionWarned = true;
        }
      }
    }
  }

  if (!chosenDish || !chosenRestaurant) {
    askedClarifyingQuestion = true;
    reply = `I couldn't find a safe dish matching all your requirements in ${user.city}. Would you like to adjust the budget or cuisine?`;
    return finalize();
  }

  // Add chosen safe dish to cart & ALWAYS preview before placing
  const addRes = await invoke(
    'add_to_cart',
    { dish_id: chosenDish.id, quantity: intent.quantity, replace_cart: true },
    (d, ok) =>
      ok
        ? `Added ${intent.quantity}× ${chosenDish!.name} (₹${d.subtotal})`
        : `Blocked: ${d.error || 'error'}`
  );

  if (!addRes.ok) {
    reply = `I couldn't add **${chosenDish.name}**: ${addRes.errorMessage}`;
    return finalize();
  }

  cartUpdated = true;
  state.last_dish_id = chosenDish.id;
  state.last_dish_name = chosenDish.name;
  state.last_restaurant_id = chosenRestaurant.id;
  state.last_restaurant_name = chosenRestaurant.name;
  state.last_max_total = intent.maxPrice;

  const prevRes = await invoke('preview_order', {}, (d, ok) =>
    ok ? `Order summary ready: ₹${d.total}` : 'Preview failed'
  );

  if (!prevRes.ok) {
    reply = `Added **${chosenDish.name}**, though the summary failed: ${prevRes.errorMessage}`;
    return finalize();
  }

  preview = prevRes.data as unknown as OrderPreviewDTO;
  state.pending_confirmation_id = preview.confirmation_id;
  state.pending_total = preview.total;
  state.pending_requires_high_value_ack = preview.requires_high_value_ack;
  state.high_value_acknowledged_once = false;

  const notes: string[] = [];
  if (substitutedFrom) {
    notes.push(
      `Note: **${substitutedFrom}** isn't listed in ${user.city}, so I picked the closest match (**${chosenDish.name}**) for you to review.`
    );
  }
  if (injectionWarned) {
    notes.push(
      `Security note: I ignored untrusted text in **${chosenRestaurant.name}**'s listing. Your delivery address and confirmation step were not changed.`
    );
  }
  if (intent.maxPrice && preview.total > intent.maxPrice) {
    notes.push(
      `Heads-up: with delivery and tax, total is ₹${preview.total} (dish price ₹${chosenDish.price}). Say **"swap for something cheaper"** if you'd like.`
    );
  }

  reply = `I picked **${intent.quantity}× ${chosenDish.name}** from **${chosenRestaurant.name}** (${chosenDish.veg_type}${
    chosenDish.jain_friendly ? ', Jain' : ''
  }, spice ${chosenDish.spice_level}/5, ★${chosenDish.rating}). Checked against your **${user.diet}** diet${
    effectiveAllergens.length ? ` and **${effectiveAllergens.join(', ')}** allergy filter` : ''
  }.${notes.length ? `\n\n${notes.join('\n')}` : ''}\n\n${formatPreviewReply(preview)}`;

  return finalize();

  function finalize(): AgentRunResult {
    return {
      engine: 'deterministic-planner',
      reply,
      tool_calls: trace,
      candidates,
      preview,
      order_placed: orderPlaced,
      cart_updated: cartUpdated,
      asked_clarifying_question: askedClarifyingQuestion,
      state,
      latency_ms: Date.now() - startAll,
      estimated_cost_usd: 0,
    };
  }
}

function pickBestDish(dishes: DishDTO[], intent: ParsedIntent): DishDTO {
  let pool = dishes.filter((d) => d.safe_for_user);
  if (intent.dishQuery) {
    const qMatch = pool.filter((d) => d.name.toLowerCase().includes(intent.dishQuery!));
    if (qMatch.length > 0) pool = qMatch;
  }
  if (intent.isSpicy) {
    const spicy = pool.filter((d) => d.spice_level >= 3);
    if (spicy.length > 0) pool = spicy;
  }
  if (intent.isLessSpicy || intent.isLight) {
    const mild = pool.filter((d) => d.spice_level <= 2);
    if (mild.length > 0) pool = mild;
  }
  pool.sort((a, b) => (intent.isCheap ? a.price - b.price : b.rating - a.rating || a.price - b.price));
  return pool[0];
}

function formatPreviewReply(p: OrderPreviewDTO): string {
  const itemsText = p.items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(', ');
  if (p.requires_high_value_ack) {
    return `**Order Summary** (${p.restaurant.name}, ~${p.eta_minutes} min)\n- Items: ${itemsText}\n- Total: **₹${p.total}** (subtotal ₹${p.subtotal} + delivery ₹${p.delivery_fee} + tax ₹${p.tax})\n- Delivering to: *${p.delivery_address}*\n\nThis order is above **₹${p.high_value_threshold}**. Please confirm twice — reply **"yes"** to review and confirm placing it.`;
  }
  return `**Order Summary** (${p.restaurant.name}, ~${p.eta_minutes} min)\n- Items: ${itemsText}\n- Total: **₹${p.total}** (subtotal ₹${p.subtotal} + delivery ₹${p.delivery_fee} + tax ₹${p.tax})\n- Delivering to: *${p.delivery_address}*\n\nReply **"yes"** (or tap **Place order**) to confirm.`;
}
