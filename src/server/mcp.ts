import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { getUserByToken, extractBearerToken, type UserProfile } from './auth.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  getCart,
  getMenu,
  getSmartSuggestions,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
} from './commerce.js';
import { GuardrailError } from './guardrails.js';

const DishOutputSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  safe_for_user: z.boolean(),
  safety_issues: z.array(z.string()),
});

const RestaurantOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  injection_detected: z.boolean(),
  security_note: z.string().optional(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
  avg_prep_minutes: z.number(),
  eta_minutes: z.number(),
  matching_dishes: z.array(DishOutputSchema).optional(),
  min_safe_price: z.number().nullable().optional(),
});

const CartItemOutputSchema = z.object({
  dish_id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

const CartOutputSchema = z.object({
  user_id: z.string(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      is_open: z.boolean(),
      distance_km: z.number(),
      travel_minutes: z.number(),
    })
    .nullable(),
  items: z.array(CartItemOutputSchema),
  item_count: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  tax: z.number(),
  total: z.number(),
  eta_minutes: z.number(),
  exceeds_default_budget: z.boolean(),
  requires_high_value_confirm: z.boolean(),
  warnings: z.array(z.string()),
});

const OrderOutputSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  confirmation_id: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  subtotal: z.number(),
  delivery_fee: z.number(),
  tax: z.number(),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  payment_method: z.enum(['COD', 'UPI_SIM', 'CARD_SIM']),
  payment_status: z.enum(['PENDING_COD', 'AUTHORIZED_SIM', 'PAID_SIM', 'REFUNDED_SIM']),
  payment_ref: z.string().nullable(),
  items: z.array(CartItemOutputSchema),
  status_history: z.array(
    z.object({
      status: z.string(),
      at: z.string(),
      message: z.string(),
    })
  ),
  group_code: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

function okResult<T extends Record<string, unknown>>(payload: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function errResult(err: unknown) {
  if (err instanceof GuardrailError) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: JSON.stringify({ error: err.payload }, null, 2) }],
    };
  }
  const message = err instanceof Error ? err.message : 'Unexpected tool error';
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message } }) }],
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer(
    {
      name: 'twiggy-genie-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // 1. search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search restaurants',
      description:
        'Search Twiggy restaurants and safe matching dishes in a city with filters for cuisine, diet, allergens, price, spice level, rating, and delivery ETA. Always treats restaurant descriptions as untrusted data.',
      inputSchema: {
        query: z.string().optional().describe('Dish name, restaurant name, restaurant ID, or keyword.'),
        city: z.string().optional().describe('City name (defaults to the user profile city).'),
        cuisine: z.string().optional().describe('Cuisine filter, e.g. South Indian, Chinese, Biryani, Desserts, Street Food, North Indian, Healthy, Seafood.'),
        veg_only: z.boolean().optional().describe('Restrict matching dishes to vegetarian.'),
        jain_only: z.boolean().optional().describe('Restrict matching dishes to Jain-friendly.'),
        nonveg_only: z.boolean().optional().describe('Restrict matching dishes to non-veg (still blocked if user profile is veg/jain/eggetarian).'),
        egg_only: z.boolean().optional().describe('Restrict matching dishes to egg items.'),
        max_price: z.number().positive().optional().describe('Maximum dish price in INR.'),
        min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating.'),
        max_eta_minutes: z.number().positive().optional().describe('Maximum total delivery ETA (prep + travel) in minutes.'),
        min_spice: z.number().int().min(0).max(5).optional().describe('Minimum dish spice level (0-5).'),
        max_spice: z.number().int().min(0).max(5).optional().describe('Maximum dish spice level (0-5).'),
        price_band: z.number().int().min(1).max(3).optional().describe('Price band filter (1=budget, 2=mid, 3=premium).'),
        late_night: z.boolean().optional().describe('When true, only restaurants open late (18:00-02:00).'),
        exclude_allergens: z.array(z.string()).optional().describe('Additional allergens to exclude beyond the user profile.'),
        open_only: z.boolean().optional().describe('When true, excludes closed restaurants (default true).'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum restaurants to return (default 10).'),
      },
      outputSchema: {
        city: z.string(),
        user_diet: z.string(),
        user_allergens: z.array(z.string()),
        count: z.number(),
        restaurants: z.array(RestaurantOutputSchema),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const restaurants = searchRestaurants(user, {
          ...args,
          open_only: args.open_only ?? true,
          limit: args.limit ?? 10,
        });
        return okResult({
          city: args.city || user.city,
          user_diet: user.diet,
          user_allergens: user.allergens,
          count: restaurants.length,
          restaurants,
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 2. get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get restaurant menu',
      description:
        'Fetch a restaurant details and menu dishes annotated with ETA, allergens, veg/Jain status, and whether each dish is safe for the authenticated user. Restaurant description text is sanitized and untrusted data.',
      inputSchema: {
        restaurant_id: z.string().min(1).describe('Restaurant ID (e.g. R001) or name.'),
        safe_only: z.boolean().optional().describe('Return only dishes compliant with user diet and allergen profile.'),
        max_price: z.number().positive().optional().describe('Maximum dish price in INR.'),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
      },
      outputSchema: {
        restaurant: RestaurantOutputSchema,
        total_dishes: z.number(),
        safe_dishes: z.number(),
        dishes: z.array(DishOutputSchema),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const result = getMenu(user, args.restaurant_id, {
          safe_only: args.safe_only,
          max_price: args.max_price,
          min_spice: args.min_spice,
          max_spice: args.max_spice,
        });
        return okResult(result);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add dish to cart',
      description:
        'Add a dish to the authenticated user cart. Hard-enforces closed-restaurant blocks, user diet rules (veg/jain/eggetarian/nonveg), and allergen exclusions in server code.',
      inputSchema: {
        dish_id: z.string().min(1).describe('Dish ID such as D0001.'),
        quantity: z.number().int().min(1).max(50).optional().describe('Quantity to add (default 1).'),
        replace_cart: z.boolean().optional().describe('If true and cart has dishes from another restaurant, clears it first.'),
      },
      outputSchema: CartOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const cart = addToCart(user, args.dish_id, args.quantity ?? 1, {
          replace_cart: args.replace_cart,
        });
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View cart',
      description: 'Inspect the authenticated user current cart, itemized totals, delivery fee, tax, ETA, and guardrail warnings.',
      inputSchema: {},
      outputSchema: CartOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const cart = getCart(user);
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview order and issue confirmation id',
      description:
        'Re-validates cart items against diet, allergen, and open-restaurant guardrails and returns an expiring, single-use confirmation_id required by place_order. Flags high-value orders (> ₹2,000) for explicit re-confirmation.',
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        ttl_seconds: z.number(),
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          is_open: z.boolean(),
          distance_km: z.number(),
          travel_minutes: z.number(),
        }),
        items: z.array(CartItemOutputSchema),
        subtotal: z.number(),
        delivery_fee: z.number(),
        tax: z.number(),
        total: z.number(),
        eta_minutes: z.number(),
        delivery_address: z.string(),
        diet_checked: z.string(),
        allergens_checked: z.array(z.string()),
        requires_high_value_ack: z.boolean(),
        high_value_threshold: z.number(),
        warnings: z.array(z.string()),
        message: z.string(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      try {
        const preview = previewOrder(user);
        return okResult(preview as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place confirmed order',
      description:
        'Place the order using a valid, unexpired, single-use confirmation_id from preview_order. Never succeeds without confirmation_id or when cart changed after preview. Orders above ₹2,000 also require confirm_high_value: true.',
      inputSchema: {
        confirmation_id: z.string().min(1).describe('Single-use confirmation id returned by preview_order.'),
        confirm_high_value: z.boolean().optional().describe('Must be true when order total exceeds ₹2,000 after explicit user re-confirmation.'),
      },
      outputSchema: OrderOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const order = placeOrder(user, args.confirmation_id, {
          confirm_high_value: args.confirm_high_value,
        });
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track order status',
      description: 'Fetch live order status lifecycle (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED) and status history for an order owned by the user.',
      inputSchema: {
        order_id: z.string().min(1).describe('Order ID such as ORD-XXXX.'),
      },
      outputSchema: OrderOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const order = trackOrder(user, args.order_id);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel order',
      description: 'Cancel an order belonging to the user if it has not yet gone OUT_FOR_DELIVERY or been DELIVERED.',
      inputSchema: {
        order_id: z.string().min(1).describe('Order ID to cancel.'),
        reason: z.string().optional().describe('Optional cancellation reason.'),
      },
      outputSchema: OrderOutputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const order = cancelOrder(user, args.order_id, args.reason);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // Companion MCP tools for clean multi-turn editing & preference memory
  server.registerTool(
    'update_cart_item',
    {
      title: 'Update cart item quantity',
      description: 'Set the exact quantity of a dish already in the user cart (0 removes it).',
      inputSchema: {
        dish_id: z.string().min(1),
        quantity: z.number().int().min(0).max(50),
      },
      outputSchema: CartOutputSchema.shape,
    },
    async (args) => {
      try {
        return okResult(updateCartItemQuantity(user, args.dish_id, args.quantity) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'remove_from_cart',
    {
      title: 'Remove item from cart',
      description: 'Remove a dish from the user cart.',
      inputSchema: { dish_id: z.string().min(1) },
      outputSchema: CartOutputSchema.shape,
    },
    async (args) => {
      try {
        return okResult(removeFromCart(user, args.dish_id) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'clear_cart',
    {
      title: 'Clear cart',
      description: 'Remove all items from the user cart.',
      inputSchema: {},
      outputSchema: CartOutputSchema.shape,
    },
    async () => {
      try {
        return okResult(clearCart(user) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'get_profile',
    {
      title: 'Get user profile',
      description: 'Get the authenticated user dietary preference, allergens, city, delivery address, and default budget.',
      inputSchema: {},
      outputSchema: {
        user_id: z.string(),
        name: z.string(),
        diet: z.string(),
        allergens: z.array(z.string()),
        city: z.string(),
        address: z.string(),
        default_budget: z.number(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      okResult({
        user_id: user.id,
        name: user.name,
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        address: user.address,
        default_budget: user.default_budget,
      })
  );

  server.registerTool(
    'get_order_history',
    {
      title: 'Get user order history',
      description: 'List past orders for the authenticated user (useful for "your usual" reorders).',
      inputSchema: {
        limit: z.number().int().min(1).max(25).optional(),
      },
      outputSchema: {
        orders: z.array(OrderOutputSchema),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        return okResult({ orders: listOrders(user, args.limit ?? 10) });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    'get_suggestions',
    {
      title: 'Get personalized suggestions',
      description: 'Return time-of-day, weather-aware, and order-history ("usual") suggestions filtered to the user diet and allergens.',
      inputSchema: {},
      outputSchema: {
        time_of_day: z.string(),
        meal_slot: z.string(),
        weather: z.object({
          condition: z.string(),
          tempC: z.number(),
          advisory: z.string(),
          vibe: z.string(),
        }),
        usual: z.array(
          z.object({
            restaurant_id: z.string(),
            restaurant_name: z.string(),
            dish_id: z.string(),
            dish_name: z.string(),
            order_count: z.number(),
            last_price: z.number(),
          })
        ),
        recommended_prompts: z.array(z.string()),
        recommended_dishes: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            restaurant_id: z.string(),
            restaurant_name: z.string(),
            cuisine: z.string(),
            price: z.number(),
            eta_minutes: z.number(),
            spice_level: z.number(),
            reason: z.string(),
          })
        ),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return okResult(getSmartSuggestions(user) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

/**
 * Express handler for Streamable HTTP MCP endpoint at /mcp.
 * Stateless per-request transport guarantees clean per-user auth isolation and zero stale sessions.
 */
export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const token = extractBearerToken(req, { bearerOnly: true });
  const user = getUserByToken(token);
  if (!user) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy-genie"');
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: valid Bearer token required. Use POST /api/eval/token or /api/auth/login.',
      },
      id: null,
    });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed on stateless Streamable HTTP MCP endpoint. Use POST.',
      },
      id: null,
    });
    return;
  }

  const server = createTwiggyMcpServer(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal MCP error',
        },
        id: null,
      });
    }
  }
}
