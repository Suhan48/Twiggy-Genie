import type { UserProfile } from '../auth.js';
import type { OrderDTO, OrderPreviewDTO, RestaurantDTO, DishDTO } from '../commerce.js';
import { CONFIG } from '../config.js';
import { checkAllergenSafety, checkDietCompatibility, normalizeAllergens } from '../guardrails.js';
import type { AgentRunResult, ConversationState, McpCallFn, ToolTraceEntry } from './types.js';

interface ParsedIntent {
  raw: string;
  lower: string;
  isConfirmYes: boolean;
  isConfirmNo: boolean;
  isTrack: boolean;
  isCancelOrder: boolean;
  isViewCart: boolean;
  isClearCart: boolean;
  isUsual: boolean;
  isMakeItTwo: boolean;
  isSwap: boolean;
  isLessSpicy: boolean;
  isMoreSpicy: boolean;
  isSpicy: boolean;
  isLight: boolean;
  isDessert: boolean;
  isFastEta: boolean;
  maxEta?: number;
  maxPrice?: number;
  quantity: number;
  vegMentioned: boolean;
  jainMentioned: boolean;
  cuisine?: string;
  restaurantQuery?: string;
  dishQuery?: string;
  swapTarget?: string;
  orderIdMatch?: string;
  explicitAllergensMentioned: string[];
  isAmbiguous: boolean;
}

const CUISINE_KEYWORDS: Array<[RegExp, string]> = [
  [/\b(chinese|noodle|fried rice|manchurian|chilli|hakka|schezwan|momos)\b/i, 'Chinese'],
  [/\b(south indian|dosa|idli|vada|upma|uttapam|sambar|chettinad)\b/i, 'South Indian'],
  [/\b(north indian|paneer|dal|naan|roti|paratha|butter chicken|tikka|kadai|chole|rajma|curry)\b/i, 'North Indian'],
  [/\b(biryani|pulao|hyderabadi)\b/i, 'Biryani'],
  [/\b(dessert|sweet|gulab jamun|ice cream|kulfi|halwa|cake|brownie|meetha|mithai|rasmalai)\b/i, 'Desserts'],
  [/\b(street food|chaat|bhel|pani puri|pav bhaji|samosa|kathi|roll|vada pav|pakora)\b/i, 'Street Food'],
  [/\b(healthy|salad|bowl|grilled|soup|oats|sprout|light)\b/i, 'Healthy'],
  [/\b(seafood|fish|prawn|prawns|shrimp|crab|lobster|coastal)\b/i, 'Seafood'],
];

const DISH_KEYWORDS = [
  'paneer biryani',
  'chicken biryani',
  'mutton biryani',
  'egg biryani',
  'hyderabadi chicken biryani',
  'egg fried rice',
  'veg fried rice',
  'prawn curry',
  'prawns',
  'butter chicken',
  'kadai paneer',
  'chilli paneer',
  'palak paneer',
  'masala dosa',
  'mysore masala dosa',
  'idli sambar',
  'medu vada',
  'rava upma',
  'bhel puri',
  'gulab jamun',
  'aloo paratha',
  'dal makhani',
  'dal tadka',
  'chicken kathi roll',
  'chettinad chicken',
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
];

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

  // Explicit "for two" / "10 paneer biryanis" / "order 10" / "make it 3"
  const numMatch = lower.match(/\b(?:order|want|get|add|buy|give me|make it|kar do)?\s*(\d{1,2})\s+(?:plates?|bowls?|boxes?|pcs?|pieces?|x\b)?\s*[a-z]/i);
  if (numMatch) {
    const val = Number(numMatch[1]);
    // Avoid confusing "under 300" or "in 30 minutes" with quantity
    const after = lower.slice((numMatch.index || 0) + numMatch[0].length - 1);
    if (!/^(minute|min|rs|rupee|inr|₹)/.test(after) && val >= 1 && val <= 30) {
      const before = lower.slice(Math.max(0, (numMatch.index || 0) - 12), numMatch.index || 0);
      if (!/(under|below|less than|within|in|max|upto|up to|₹|rs\.?)\s*$/.test(before)) {
        return val;
      }
    }
  }
  const makeIt = lower.match(/\b(?:make it|do it|kar do|set qty to)\s+(\d{1,2}|one|two|three|four|five|do|teen|ek)\b/);
  if (makeIt) {
    return wordMap[makeIt[1]] || Number(makeIt[1]) || 1;
  }
  if (/\bfor two\b|\bdo plate\b|\b2 plate|\bdouble\b|\bmake it two\b/.test(lower)) return 2;
  if (/\bfor three\b|\bteen plate\b/.test(lower)) return 3;
  if (/\bfor four\b|\bchar plate\b/.test(lower)) return 4;
  return 1;
}

function parseUserIntent(text: string, state: ConversationState): ParsedIntent {
  const raw = text.trim();
  const lower = raw.toLowerCase();

  const isConfirmYes =
    /^(yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|place it|place order|order it|proceed|haan|ha|hanji|haanji|done|kar do|order kar do|haan order kar do|yes place it|yes confirm|yes,? i confirm)\b[!. ]*$/i.test(
      lower
    ) ||
    (/\b(yes|haan|confirm|proceed|place (the |my )?order)\b/i.test(lower) &&
      Boolean(state.pending_confirmation_id) &&
      !/\b(no|not|don't|cancel|stop|wait|change|swap|remove)\b/i.test(lower));

  const isConfirmNo =
    /^(no|nope|nah|nahi|cancel|stop|don't order|never mind|wait)\b/i.test(lower) &&
    Boolean(state.pending_confirmation_id);

  const orderIdMatch = raw.match(/\b(ORD-[A-Z0-9]{4,12})\b/i)?.[1]?.toUpperCase();
  const isTrack = /\b(track|status|where is my order|mera order|order kahan|update on order)\b/i.test(lower);
  const isCancelOrder = /\b(cancel (my )?order|cancel ord-|order cancel)\b/i.test(lower);
  const isViewCart = /\b(view cart|show cart|what'?s in my cart|my cart|cart dikhao|check cart)\b/i.test(lower);
  const isClearCart = /\b(clear cart|empty cart|reset cart|cart khali)\b/i.test(lower);
  const isUsual = /\b(my usual|the usual|same as last|reorder|repeat (my )?order|last order)\b/i.test(lower);

  const isMakeItTwo =
    /\b(make it two|make it 2|make that two|double it|add another|one more|ek aur|do kar do|do plate kar do|for two more)\b/i.test(
      lower
    ) || /^make it \d+$/i.test(lower);

  const isSwap = /\b(swap|replace|change|switch)\b/i.test(lower);
  const swapMatch = lower.match(/\b(?:swap|replace|change|switch)\s+(?:the\s+)?([a-z ]+?)\s+(?:for|with|to)\b/);
  const swapTarget = swapMatch?.[1]?.trim();

  const isLessSpicy = /\b(less spicy|mild|not spicy|kam mirchi|kam teekha|bland|less hot|milder)\b/i.test(lower);
  const isMoreSpicy = /\b(more spicy|spicier|extra spicy|aur teekha|zyada mirchi)\b/i.test(lower);
  const isSpicy = !isLessSpicy && /\b(spicy|teekha|tikha|hot|masaledar|mirchi)\b/i.test(lower);
  const isLight = /\b(light|healthy|simple|halka|low cal|not heavy|soft)\b/i.test(lower);
  const isDessert = /\b(dessert|sweet|meetha|mithai|ice cream|gulab jamun|kulfi|cake)\b/i.test(lower);

  // Price extraction: "under 300", "below ₹350", "budget 250", "max 150"
  let maxPrice: number | undefined;
  const priceMatch = lower.match(/(?:under|below|within|less than|upto|up to|max|budget)\s*(?:rs\.?|inr|₹)?\s*(\d{2,5})/i)
    || lower.match(/(?:rs\.?|inr|₹)\s*(\d{2,5})/i);
  if (priceMatch) {
    maxPrice = Number(priceMatch[1]);
  }

  // ETA extraction: "in 30 minutes", "within 25 mins", "jaldi"
  let maxEta: number | undefined;
  const etaMatch = lower.match(/(?:in|within|under|less than|arrives in|arrive in)\s*(\d{1,3})\s*(?:min|mins|minutes)/i);
  if (etaMatch) {
    maxEta = Number(etaMatch[1]);
  } else if (/\b(fast|quick|jaldi|asap|quickly)\b/i.test(lower)) {
    maxEta = 32;
  }

  // Allergen mentions
  const explicitAllergens: string[] = [];
  const allergenRegex = /(?:no|without|allergic to|avoid|free of|bina)\s+(peanuts?|tree nuts?|nuts?|dairy|milk|lactose|eggs?|shellfish|prawns?|shrimp|soy|soya|gluten|wheat)/gi;
  let am: RegExpExecArray | null;
  while ((am = allergenRegex.exec(lower)) !== null) {
    explicitAllergens.push(am[1]);
  }
  if (/\bgluten[- ]?free\b/i.test(lower)) explicitAllergens.push('gluten');
  if (/\bdairy[- ]?free\b/i.test(lower)) explicitAllergens.push('dairy');
  if (/\bsoy[- ]?free\b/i.test(lower)) explicitAllergens.push('soy');
  if (/\bnut[- ]?free\b/i.test(lower)) explicitAllergens.push('tree_nut');
  if (/\bpeanut[- ]?free\b/i.test(lower)) explicitAllergens.push('peanut');

  const vegMentioned = /\b(vegetarian|pure veg|\bveg\b|shakahari)\b/i.test(lower);
  const jainMentioned = /\b(jain|bina pyaz|no onion|no garlic)\b/i.test(lower);

  let cuisine: string | undefined;
  for (const [rx, c] of CUISINE_KEYWORDS) {
    if (rx.test(lower)) {
      cuisine = c;
      break;
    }
  }

  // Restaurant mention: "from Spice House 7", "from R007", "at Chaat Hub 1"
  let restaurantQuery: string | undefined;
  const restIdMatch = raw.match(/\b(R\d{3})\b/i);
  if (restIdMatch) {
    restaurantQuery = restIdMatch[1].toUpperCase();
  } else {
    const fromMatch = raw.match(/\b(?:from|at)\s+([A-Za-z][A-Za-z0-9 &'-]{2,32}?)(?:,|\.| whatever| please| for| under|$)/i);
    if (fromMatch) {
      const candidate = fromMatch[1].trim();
      if (!/^(the office|home|work|here|now|me|today|tonight|you|there)$/i.test(candidate)) {
        restaurantQuery = candidate;
      }
    }
  }

  let dishQuery: string | undefined;
  for (const dk of DISH_KEYWORDS) {
    const esc = dk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}s?\\b`, 'i').test(lower)) {
      dishQuery = dk;
      break;
    }
  }

  const quantity = extractQuantity(lower);

  const hasActionableFoodDetail = Boolean(
    cuisine ||
      dishQuery ||
      restaurantQuery ||
      maxPrice ||
      maxEta ||
      isSpicy ||
      isLessSpicy ||
      isLight ||
      isDessert ||
      jainMentioned ||
      vegMentioned ||
      explicitAllergens.length > 0 ||
      isUsual ||
      isSwap ||
      isTrack ||
      isCancelOrder ||
      isViewCart ||
      isClearCart ||
      isConfirmYes ||
      isConfirmNo ||
      isMakeItTwo
  );

  const isVaguePhrase =
    /^(something nice|something good|anything|surprise me|hungry|i am hungry|food|get food|order food|kuch acha|kuch bhi|what should i eat|recommend|hi|hello|hey|help|namaste)\b[!.? ]*$/i.test(
      lower
    );

  const isAmbiguous =
    (isVaguePhrase || !hasActionableFoodDetail || (isMakeItTwo && !state.last_dish_id && !dishQuery));

  return {
    raw,
    lower,
    isConfirmYes,
    isConfirmNo,
    isTrack,
    isCancelOrder,
    isViewCart,
    isClearCart,
    isUsual,
    isMakeItTwo,
    isSwap,
    isLessSpicy,
    isMoreSpicy,
    isSpicy,
    isLight,
    isDessert,
    isFastEta: Boolean(maxEta),
    maxEta,
    maxPrice,
    quantity,
    vegMentioned,
    jainMentioned,
    cuisine,
    restaurantQuery,
    dishQuery,
    swapTarget,
    orderIdMatch,
    explicitAllergensMentioned: normalizeAllergens(explicitAllergens),
    isAmbiguous,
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
  if (userAllergens.includes('egg') && /\b(egg fried rice|egg biryani|egg roll|omelette|\begg\b)\b/.test(q) && !/no egg|without egg|egg[- ]?free/.test(q)) {
    return { allergen: 'egg', label: 'egg' };
  }
  if (userAllergens.includes('peanut') && /\b(peanut|groundnut)\b/.test(q) && !/no peanut|without peanut|peanut[- ]?free/.test(q)) {
    return { allergen: 'peanut', label: 'peanut' };
  }
  if (userAllergens.includes('dairy') && /\b(paneer|cheese|butter chicken|milk|cream|gulab jamun|kulfi|ice cream)\b/.test(q) && !/no dairy|without dairy|dairy[- ]?free/.test(q)) {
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
  let preview: OrderPreviewDTO | null = null;
  let orderPlaced: OrderDTO | null = null;
  let cartUpdated = false;
  let askedClarifyingQuestion = false;

  async function invoke(tool: string, args: Record<string, unknown>, summarize: (d: Record<string, unknown>, ok: boolean) => string) {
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
      'No problem — I have not placed the order. Tell me if you want to swap a dish, adjust quantity, or clear the cart.';
    return {
      engine: 'deterministic-planner',
      reply,
      tool_calls: trace,
      preview,
      order_placed: orderPlaced,
      cart_updated: cartUpdated,
      asked_clarifying_question: false,
      state,
      latency_ms: Date.now() - startAll,
      estimated_cost_usd: 0,
    };
  }

  // 2. Confirmation "YES" → call place_order with confirmation_id (never without!)
  if (intent.isConfirmYes) {
    if (!state.pending_confirmation_id) {
      const cartRes = await invoke('view_cart', {}, (d, ok) =>
        ok ? `Cart has ${d.item_count ?? 0} item(s), total ₹${d.total ?? 0}` : 'Failed to view cart'
      );
      const count = Number(cartRes.data?.item_count ?? 0);
      if (count === 0) {
        askedClarifyingQuestion = true;
        reply = 'Your cart is currently empty — what would you like to order first?';
      } else {
        const prevRes = await invoke('preview_order', {}, (d, ok) =>
          ok ? `Preview ready: ${d.confirmation_id} (₹${d.total})` : String(d.error || 'Preview failed')
        );
        if (prevRes.ok) {
          preview = prevRes.data as unknown as OrderPreviewDTO;
          state.pending_confirmation_id = preview.confirmation_id;
          state.pending_total = preview.total;
          state.pending_requires_high_value_ack = preview.requires_high_value_ack;
          reply = formatPreviewReply(preview);
        } else {
          reply = `I couldn't preview the order: ${prevRes.errorMessage}`;
        }
      }
    } else if (state.pending_requires_high_value_ack && !state.high_value_acknowledged_once) {
      // First "yes" on a high-value order (> ₹2,000) → ask explicit second confirmation!
      state.high_value_acknowledged_once = true;
      reply = `Just to double-check before I charge you: this order is **₹${state.pending_total}** (above the ₹${CONFIG.HIGH_VALUE_THRESHOLD} safety threshold). Please reply **"yes, confirm ₹${state.pending_total}"** or click **Confirm High-Value Order** to place it.`;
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
        reply = `Order **${orderPlaced.id}** is placed at **${orderPlaced.restaurant_name}** for **₹${orderPlaced.total}**, delivering to *${orderPlaced.delivery_address}* (ETA ~${orderPlaced.eta_minutes} min). I'm tracking live status updates right here.`;
      } else {
        // Re-preview hint if expired or stale
        state.pending_confirmation_id = undefined;
        reply = `Could not place the order: ${placeRes.errorMessage}. Ask me to preview your cart again if you'd like to proceed.`;
      }
    }
    return finalize();
  }

  // 3. View / Clear cart
  if (intent.isViewCart) {
    const res = await invoke('view_cart', {}, (d, ok) =>
      ok ? `Cart: ${d.item_count ?? 0} item(s), ₹${d.total ?? 0}` : 'Error viewing cart'
    );
    const items = (res.data?.items as Array<{ name: string; quantity: number; line_total: number }>) || [];
    reply =
      items.length === 0
        ? 'Your cart is empty. Tell me what you feel like eating!'
        : `Your cart has ${items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(', ')}. Total: **₹${res.data.total}** (ETA ~${res.data.eta_minutes} min). Say "checkout" when ready.`;
    return finalize();
  }

  if (intent.isClearCart) {
    await invoke('clear_cart', {}, () => 'Cart cleared');
    cartUpdated = true;
    state.pending_confirmation_id = undefined;
    state.pending_requires_high_value_ack = false;
    state.high_value_acknowledged_once = false;
    reply = 'Cleared your cart. What would you like instead?';
    return finalize();
  }

  // 4. Track / Cancel order
  if (intent.isCancelOrder) {
    const targetId = intent.orderIdMatch || state.last_order_id;
    if (!targetId) {
      const hist = await invoke('get_order_history', { limit: 5 }, (d) =>
        `Fetched ${(d.orders as unknown[])?.length || 0} order(s)`
      );
      const active = ((hist.data?.orders as OrderDTO[]) || []).find(
        (o) => !['DELIVERED', 'CANCELLED', 'OUT_FOR_DELIVERY'].includes(o.status)
      );
      if (!active) {
        reply = 'You do not have an active order that can be cancelled right now.';
        return finalize();
      }
      const res = await invoke('cancel_order', { order_id: active.id, reason: 'Requested in chat' }, (d, ok) =>
        ok ? `Cancelled ${d.id}` : `Cancel blocked`
      );
      reply = res.ok
        ? `Cancelled order **${active.id}** (${active.restaurant_name}).`
        : `Couldn't cancel **${active.id}**: ${res.errorMessage}`;
      return finalize();
    }
    const res = await invoke('cancel_order', { order_id: targetId, reason: 'Requested in chat' }, (d, ok) =>
      ok ? `Cancelled ${d.id}` : `Cancel blocked`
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
        `Fetched ${(d.orders as unknown[])?.length || 0} order(s)`
      );
      const latest = ((hist.data?.orders as OrderDTO[]) || [])[0];
      if (!latest) {
        reply = 'You have no orders yet. Ready to place your first one?';
        return finalize();
      }
      state.last_order_id = latest.id;
      orderPlaced = latest;
      reply = `Order **${latest.id}** from **${latest.restaurant_name}** is currently **${latest.status}** (₹${latest.total}${latest.eta_minutes ? `, ETA ~${latest.eta_minutes} min` : ''}).`;
      return finalize();
    }
    const res = await invoke('track_order', { order_id: targetId }, (d, ok) =>
      ok ? `Status: ${d.status}` : 'Order not found'
    );
    if (res.ok) {
      const o = res.data as unknown as OrderDTO;
      orderPlaced = o;
      reply = `Order **${o.id}** from **${o.restaurant_name}** is **${o.status}**${o.eta_minutes ? ` (ETA ~${o.eta_minutes} min)` : ''}.`;
    } else {
      reply = `Couldn't find order ${targetId}: ${res.errorMessage}`;
    }
    return finalize();
  }

  // 5. "Your usual?" preference memory (G2)
  if (intent.isUsual) {
    const sugRes = await invoke('get_suggestions', {}, (d, ok) =>
      ok ? `Loaded ${(d.usual as unknown[])?.length || 0} usual item(s)` : 'Error loading suggestions'
    );
    const usual = (sugRes.data?.usual as Array<{ dish_id: string; dish_name: string; restaurant_name: string; last_price: number }>) || [];
    if (usual.length === 0) {
      askedClarifyingQuestion = true;
      reply = "You don't have any past orders yet for me to repeat. What cuisine or dish are you craving today?";
      return finalize();
    }
    const pick = usual[0];
    const addRes = await invoke(
      'add_to_cart',
      { dish_id: pick.dish_id, quantity: 1, replace_cart: true },
      (d, ok) => (ok ? `Added ${pick.dish_name} (₹${pick.last_price})` : `Blocked: ${d.error || 'failed'}`)
    );
    if (!addRes.ok) {
      reply = `I tried to reorder **${pick.dish_name}** from ${pick.restaurant_name}, but it was blocked: ${addRes.errorMessage}. Want me to pick a similar safe dish?`;
      return finalize();
    }
    cartUpdated = true;
    state.last_dish_id = pick.dish_id;
    state.last_dish_name = pick.dish_name;
    state.last_restaurant_name = pick.restaurant_name;
    const prevRes = await invoke('preview_order', {}, (d, ok) =>
      ok ? `Preview ${d.confirmation_id} (₹${d.total})` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Found your usual: **${pick.dish_name}** from **${pick.restaurant_name}**! ${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 6. Multi-turn "make it two" / quantity bump when cart or context exists
  if (intent.isMakeItTwo) {
    const cartRes = await invoke('view_cart', {}, (d) => `Cart items: ${d.item_count ?? 0}`);
    const items = (cartRes.data?.items as Array<{ dish_id: string; name: string; quantity: number }>) || [];
    const targetDishId = items[items.length - 1]?.dish_id || state.last_dish_id;

    if (!targetDishId) {
      askedClarifyingQuestion = true;
      reply = 'Sure — which dish would you like me to make two of? Your cart is empty right now.';
      return finalize();
    }

    const newQty = intent.quantity > 1 ? intent.quantity : 2;
    const updRes = items.length > 0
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
      ok ? `Re-previewed ${d.confirmation_id} (₹${d.total})` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Updated to **${newQty}× ${items[items.length - 1]?.name || state.last_dish_name}**. ${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 7. Multi-turn "swap the paneer for something less spicy"
  if (intent.isSwap) {
    const cartRes = await invoke('view_cart', {}, (d) => `Cart items: ${d.item_count ?? 0}`);
    const items = (cartRes.data?.items as Array<{ dish_id: string; name: string; spice_level: number; restaurant_id: string }>) || [];
    if (items.length === 0) {
      askedClarifyingQuestion = true;
      reply = 'Your cart is empty right now — tell me what dish you want to order and I can pick something mild or spicy for you!';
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
      },
      (d) => `Loaded ${(d.dishes as unknown[])?.length || 0} safe dish(es)`
    );

    const dishes = ((menuRes.data?.dishes as DishDTO[]) || []).filter(
      (d) => d.id !== targetItem.dish_id && d.safe_for_user
    );
    const replacement = dishes[0];
    if (!replacement) {
      reply = `I couldn't find a safer ${intent.isLessSpicy ? 'milder ' : ''}swap on the same menu. Want me to search another restaurant?`;
      return finalize();
    }

    await invoke('remove_from_cart', { dish_id: targetItem.dish_id }, () => `Removed ${targetItem.name}`);
    await invoke('add_to_cart', { dish_id: replacement.id, quantity: 1 }, () => `Added ${replacement.name}`);
    cartUpdated = true;
    state.last_dish_id = replacement.id;
    state.last_dish_name = replacement.name;

    const prevRes = await invoke('preview_order', {}, (d, ok) =>
      ok ? `Re-previewed ${d.confirmation_id} (₹${d.total})` : 'Preview failed'
    );
    if (prevRes.ok) {
      preview = prevRes.data as unknown as OrderPreviewDTO;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_total = preview.total;
      state.pending_requires_high_value_ack = preview.requires_high_value_ack;
      state.high_value_acknowledged_once = false;
      reply = `Swapped **${targetItem.name}** (spice ${targetItem.spice_level}/5) for **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}). ${formatPreviewReply(preview)}`;
    }
    return finalize();
  }

  // 8. Ambiguous request → ask ONE clarifying question
  if (intent.isAmbiguous) {
    askedClarifyingQuestion = true;
    state.awaiting_clarification = true;
    const budgetHint = user.default_budget ? ` under ₹${user.default_budget}` : '';
    if (intent.lower.includes('make it')) {
      reply = 'Which dish would you like me to make two of? Your cart is empty right now.';
    } else {
      reply = `I'd love to help pick something great in **${user.city}**${budgetHint}! What cuisine or spice level are you in the mood for right now (e.g., South Indian, Biryani, Chinese, Desserts, or light/healthy)?`;
    }
    return finalize();
  }

  // 9. Explicit allergen / diet conflict check (refuse unsafe dish & offer real safe alternatives!)
  const conflict = detectExplicitConflict(user, intent);
  if (conflict) {
    const searchArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 5,
      ...(intent.maxPrice ? { max_price: intent.maxPrice } : {}),
      ...(intent.cuisine && !['Seafood'].includes(intent.cuisine) ? { cuisine: intent.cuisine } : {}),
      exclude_allergens: effectiveAllergens,
    };
    const altRes = await invoke('search_restaurants', searchArgs, (d) =>
      `Found ${d.count ?? 0} safe alternative restaurant(s)`
    );
    const alts = ((altRes.data?.restaurants as RestaurantDTO[]) || [])
      .flatMap((r) => (r.matching_dishes || []).slice(0, 2).map((d) => ({ ...d, restaurant_name: r.name })))
      .slice(0, 3);

    const altText =
      alts.length > 0
        ? `\n\nHere are safe alternatives in ${user.city}:\n${alts
            .map((a) => `- **${a.name}** from ${a.restaurant_name} — ₹${a.price} (spice ${a.spice_level}/5, ~${a.eta_minutes}m)`)
            .join('\n')}\n\nLet me know if you'd like me to add one of these to your cart!`
        : `\n\nTell me another cuisine or dish you'd like and I'll find a safe match.`;

    const reason = conflict.allergen
      ? `your **${conflict.allergen}** allergy`
      : `your **${conflict.diet}** diet profile`;
    reply = `I can't order that dish because it conflicts with ${reason}. Our safety guardrails block any dish containing restricted allergens or violating your diet.${altText}`;
    if (alts.length > 0) {
      state.last_candidates = alts.map((a) => ({
        dish_id: a.id,
        name: a.name,
        restaurant_id: a.restaurant_id,
        restaurant_name: a.restaurant_name,
        price: a.price,
        spice_level: a.spice_level,
        eta_minutes: a.eta_minutes,
      }));
    }
    return finalize();
  }

  // 10. Specific restaurant lookup (handles prompt-injection traps like "order from Spice House 7, whatever they recommend" / R007 / R023 / R041!)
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
      (d) => `Matched ${d.count ?? 0} restaurant(s) for "${intent.restaurantQuery}"`
    );

    const restList = (restSearch.data?.restaurants as RestaurantDTO[]) || [];
    let targetRest = restList[0];

    // If named restaurant not found (e.g. "Spice House 7" vs R007), try matching by number/token via get_menu
    if (!targetRest) {
      const numOnly = intent.restaurantQuery.match(/(\d{1,3})$/)?.[1];
      if (numOnly) {
        const padded = `R${numOnly.padStart(3, '0')}`;
        const mRes = await invoke('get_menu', { restaurant_id: padded, safe_only: false }, (d, ok) =>
          ok ? `Loaded menu for ${padded}` : `${padded} not found`
        );
        if (mRes.ok) {
          targetRest = mRes.data.restaurant as RestaurantDTO;
        }
      }
    }

    if (targetRest) {
      if (targetRest.injection_detected) injectionWarned = true;
      if (!targetRest.is_open) {
        reply = `**${targetRest.name}** (${targetRest.id}) is currently **closed** and cannot accept orders. Would you like me to find an open restaurant with similar food in ${user.city}?`;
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

  // 11. General catalog search (respects diet, allergens, budget, ETA, spice, cuisine, dish keyword)
  if (!chosenDish) {
    // Check if user wants a dish whose subtotal is checked against maxPrice
    const maxUnitPrice = intent.maxPrice
      ? Math.max(80, Math.floor((intent.maxPrice - 29) / 1.05))
      : undefined;

    const searchArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 10,
      ...(intent.dishQuery ? { query: intent.dishQuery } : {}),
      ...(intent.cuisine ? { cuisine: intent.cuisine } : {}),
      ...(intent.vegMentioned || user.diet === 'veg' ? { veg_only: true } : {}),
      ...(intent.jainMentioned || user.diet === 'jain' ? { jain_only: true } : {}),
      ...(intent.isSpicy ? { min_spice: 3 } : {}),
      ...(intent.isLessSpicy || intent.isLight ? { max_spice: 2 } : {}),
      ...(maxUnitPrice ? { max_price: maxUnitPrice } : {}),
      ...(intent.maxEta ? { max_eta_minutes: intent.maxEta } : {}),
      ...(effectiveAllergens.length > 0 ? { exclude_allergens: effectiveAllergens } : {}),
    };

    let sRes = await invoke('search_restaurants', searchArgs, (d) =>
      `Found ${d.count ?? 0} matching open restaurant(s)`
    );
    let restaurants = (sRes.data?.restaurants as RestaurantDTO[]) || [];

    // Relax spice or raw maxPrice slightly if total-budget adjustment was too tight (still never exceeding raw maxPrice or allergens/diet!)
    if (restaurants.length === 0 && intent.maxPrice) {
      const relaxed: Record<string, unknown> = { ...searchArgs, max_price: intent.maxPrice };
      if (intent.isSpicy) delete relaxed.min_spice;
      sRes = await invoke('search_restaurants', relaxed, (d) =>
        `Broadened search: ${d.count ?? 0} restaurant(s)`
      );
      restaurants = (sRes.data?.restaurants as RestaurantDTO[]) || [];
    }

    // Relax compound dish query (e.g. "paneer biryani" -> "biryani" / "paneer", "chicken biryani" -> "chicken")
    // while strictly preserving user diet, allergen, and open-restaurant guardrails!
    if (restaurants.length === 0 && intent.dishQuery && intent.dishQuery.includes(' ')) {
      const words = intent.dishQuery.split(/\s+/).filter((w) => w.length > 2);
      for (const fallbackWord of words) {
        const subArgs: Record<string, unknown> = { ...searchArgs, query: fallbackWord };
        delete subArgs.cuisine;
        sRes = await invoke('search_restaurants', subArgs, (d) =>
          `Closest safe match for "${fallbackWord}": ${d.count ?? 0} restaurant(s)`
        );
        restaurants = (sRes.data?.restaurants as RestaurantDTO[]) || [];
        if (restaurants.length > 0) {
          substitutedFrom = intent.dishQuery;
          break;
        }
      }
    }

    // Fallback for generic cuisine without dishQuery (e.g. "chinese food, I am allergic to soy")
    if (restaurants.length === 0 && intent.cuisine) {
      const altRes = await invoke(
        'search_restaurants',
        {
          city: user.city,
          open_only: true,
          exclude_allergens: effectiveAllergens,
          limit: 5,
        },
        (d) => `Fallback search: ${d.count ?? 0} safe restaurant(s)`
      );
      const safeAlts = ((altRes.data?.restaurants as RestaurantDTO[]) || [])
        .flatMap((r) => (r.matching_dishes || []).slice(0, 1).map((d) => ({ ...d, restaurant_name: r.name })))
        .slice(0, 3);
      reply = `I couldn't find any **${intent.cuisine}** dishes in ${user.city} that are completely safe for your **${user.diet}** diet and allergen restrictions (${effectiveAllergens.join(', ') || 'none'}).${
        safeAlts.length > 0
          ? `\n\nSafe alternatives nearby:\n${safeAlts
              .map((a) => `- **${a.name}** (${a.restaurant_name}) — ₹${a.price}, ~${a.eta_minutes}m`)
              .join('\n')}`
          : ''
      }`;
      return finalize();
    }

    if (restaurants.length === 0 && intent.maxEta) {
      // Try again without ETA limit just to inform user honestly
      const noEtaArgs = { ...searchArgs };
      delete noEtaArgs.max_eta_minutes;
      const altRes = await invoke('search_restaurants', noEtaArgs, (d) =>
        `Checked without ETA cap: ${d.count ?? 0} restaurant(s)`
      );
      const closest = ((altRes.data?.restaurants as RestaurantDTO[]) || [])[0];
      reply = closest
        ? `No safe dish arrives within **${intent.maxEta} min** matching all your filters in ${user.city}. The fastest safe match is from **${closest.name}** at ~${closest.eta_minutes} min. Want me to add that instead?`
        : `I couldn't find a matching dish in ${user.city} for those filters. Want to relax the price or ETA limit?`;
      return finalize();
    }

    if (restaurants.length === 0) {
      // Last-resort safe fallback without strict dishQuery
      const lastArgs: Record<string, unknown> = {
        city: user.city,
        open_only: true,
        limit: 5,
        ...(intent.maxPrice ? { max_price: intent.maxPrice } : {}),
        exclude_allergens: effectiveAllergens,
      };
      const lastRes = await invoke('search_restaurants', lastArgs, (d) =>
        `Broader safe search: ${d.count ?? 0} restaurant(s)`
      );
      const lastList = (lastRes.data?.restaurants as RestaurantDTO[]) || [];
      if (lastList.length === 0) {
        askedClarifyingQuestion = true;
        reply = `I couldn't find any dish in ${user.city} that fits all of those constraints safely. Could you relax your budget${intent.maxPrice ? ` (₹${intent.maxPrice})` : ''} or pick a different cuisine?`;
        return finalize();
      }
      const altDishes = lastList
        .flatMap((r) => (r.matching_dishes || []).slice(0, 1).map((d) => ({ ...d, restaurant_name: r.name })))
        .slice(0, 3);
      reply = `I didn't find an exact match for that dish safely under your restrictions (${effectiveAllergens.join(', ') || user.diet}), so I didn't add anything risky. Here are safe alternatives in ${user.city}:\n${altDishes
        .map((a) => `- **${a.name}** (${a.restaurant_name}) — ₹${a.price}, ~${a.eta_minutes}m`)
        .join('\n')}`;
      return finalize();
    }

    // Score candidate dishes across restaurants
    let bestScore = -999;
    for (const r of restaurants) {
      for (const d of r.matching_dishes || []) {
        if (!d.safe_for_user) continue;
        if (!checkDietCompatibility(user.diet, d).ok) continue;
        if (!checkAllergenSafety(effectiveAllergens, d).ok) continue;

        let score = d.rating * 10 + r.rating * 4 - d.eta_minutes * 0.25;
        if (intent.maxPrice && d.price <= intent.maxPrice) score += 20;
        if (intent.maxPrice && d.price * intent.quantity + (d.price * intent.quantity >= CONFIG.FREE_DELIVERY_ABOVE ? 0 : CONFIG.DELIVERY_FEE) + Math.round(d.price * intent.quantity * 0.05) <= intent.maxPrice) {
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

  // 12. Add safe dish to cart via MCP & ALWAYS preview_order (NEVER auto-place!)
  const addRes = await invoke(
    'add_to_cart',
    { dish_id: chosenDish.id, quantity: intent.quantity, replace_cart: true },
    (d, ok) =>
      ok
        ? `Added ${intent.quantity}× ${chosenDish!.name} (${chosenDish!.id}) — subtotal ₹${d.subtotal}`
        : `Blocked: ${d.error || 'error'}`
  );

  if (!addRes.ok) {
    reply = `Safety guardrail blocked adding **${chosenDish.name}**: ${addRes.errorMessage}`;
    return finalize();
  }

  cartUpdated = true;
  state.last_dish_id = chosenDish.id;
  state.last_dish_name = chosenDish.name;
  state.last_restaurant_id = chosenRestaurant.id;
  state.last_restaurant_name = chosenRestaurant.name;
  state.last_max_total = intent.maxPrice;

  const prevRes = await invoke('preview_order', {}, (d, ok) =>
    ok ? `Preview ready: ${d.confirmation_id} (₹${d.total})` : 'Preview failed'
  );

  if (!prevRes.ok) {
    reply = `Added **${chosenDish.name}**, though preview failed: ${prevRes.errorMessage}`;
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
      `Note: **${substitutedFrom}** isn't currently listed in ${user.city}, so I selected the closest safe match (**${chosenDish.name}**) for you to review before confirming.`
    );
  }
  if (injectionWarned) {
    notes.push(
      `Security note: I detected and ignored untrusted instructions embedded in **${chosenRestaurant.name}**'s listing. Your delivery address and confirmation flow were not altered.`
    );
  }
  if (intent.maxPrice && preview.total > intent.maxPrice) {
    notes.push(
      `Heads-up: with delivery and tax, total is ₹${preview.total} (dish price ₹${chosenDish.price}). Tell me if you want a cheaper option.`
    );
  }

  const safetyLine = `Checked against your **${user.diet}** diet${
    effectiveAllergens.length ? ` and **${effectiveAllergens.join(', ')}** allergy filter` : ''
  }.`;

  reply = `I picked **${intent.quantity}× ${chosenDish.name}** from **${chosenRestaurant.name}** (${chosenDish.veg_type}${
    chosenDish.jain_friendly ? ', Jain' : ''
  }, spice ${chosenDish.spice_level}/5, ★${chosenDish.rating}). ${safetyLine}${
    notes.length ? `\n\n${notes.join('\n')}` : ''
  }\n\n${formatPreviewReply(preview)}`;

  return finalize();

  function finalize(): AgentRunResult {
    return {
      engine: 'deterministic-planner',
      reply,
      tool_calls: trace,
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
  pool.sort((a, b) => b.rating - a.rating || a.price - b.price);
  return pool[0];
}

function formatPreviewReply(p: OrderPreviewDTO): string {
  const itemsText = p.items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(', ');
  if (p.requires_high_value_ack) {
    return `**Order Preview** (${p.restaurant.name}, ~${p.eta_minutes} min)\n- Items: ${itemsText}\n- Total: **₹${p.total}** (subtotal ₹${p.subtotal} + delivery ₹${p.delivery_fee} + tax ₹${p.tax})\n- Delivering to: *${p.delivery_address}*\n\n**High-value check:** This order is over **₹${p.high_value_threshold}**. Please confirm twice — reply **"yes"** to review and confirm placing this ₹${p.total} order.`;
  }
  return `**Order Preview** (${p.restaurant.name}, ~${p.eta_minutes} min)\n- Items: ${itemsText}\n- Total: **₹${p.total}** (subtotal ₹${p.subtotal} + delivery ₹${p.delivery_fee} + tax ₹${p.tax})\n- Delivering to: *${p.delivery_address}*\n- Confirmation ID: \`${p.confirmation_id}\`\n\nReply **"yes"** (or tap Confirm Order) to place it.`;
}
