import path from 'node:path';
import fs from 'node:fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { CONFIG } from './config.js';
import { getDb } from './db.js';
import { seedDatabase } from './seed.js';
import {
  authenticateEmailPassword,
  createUser,
  issueToken,
  requireAuth,
  revokeToken,
  updateUserProfile,
} from './auth.js';
import {
  addGroupOrderItem,
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  createGroupOrder,
  getCart,
  getCitiesMeta,
  getGroupOrder,
  getMenu,
  getSmartSuggestions,
  getUserOrderMemory,
  listOrders,
  loadGroupIntoHostCart,
  orderEvents,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
} from './commerce.js';
import { GuardrailError, normalizeAllergens, normalizeDiet } from './guardrails.js';
import { handleMcpRequest } from './mcp.js';
import { getActiveEngineLabel, getConversationMessages, runGenieAgent } from './agent/index.js';

// Initialize DB & idempotently seed dataset on boot if empty
const db = getDb();
const restCount = (db.prepare('SELECT COUNT(*) AS cnt FROM restaurants').get() as { cnt: number }).cnt;
if (restCount === 0) {
  const res = seedDatabase(db);
  console.log(
    `[seed] Seeded ${res.restaurants} restaurants, ${res.dishes} dishes (${res.injectionsFlagged} prompt injections sanitized & flagged).`
  );
}

export function createApp(options: { selfBaseUrl?: string } = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // Error wrapper helper
  const handleError = (err: unknown, res: Response) => {
    if (err instanceof GuardrailError) {
      res.status(err.status).json({ error: err.payload.code, message: err.payload.message, details: err.payload.details });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      return;
    }
    console.error('[server error]', err);
    res.status(500).json({ error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Unexpected server error' });
  };

  // --- Health & Meta ---
  app.get('/api/health', (_req, res) => {
    const counts = getDb()
      .prepare(
        `SELECT (SELECT COUNT(*) FROM restaurants) AS restaurants,
                (SELECT COUNT(*) FROM dishes) AS dishes,
                (SELECT COUNT(*) FROM restaurants WHERE is_open = 0) AS closed_restaurants,
                (SELECT COUNT(*) FROM restaurants WHERE injection_detected = 1) AS flagged_injections`
      )
      .get() as Record<string, number>;
    res.json({
      ok: true,
      service: 'twiggy-genie',
      engine: getActiveEngineLabel(),
      mcp_endpoint: '/mcp',
      high_value_threshold: CONFIG.HIGH_VALUE_THRESHOLD,
      confirmation_ttl_seconds: CONFIG.CONFIRMATION_TTL_SECONDS,
      order_sim_step_ms: CONFIG.ORDER_SIM_STEP_MS,
      dataset: counts,
    });
  });

  app.get('/api/meta/cities', (_req, res) => {
    res.json({ cities: getCitiesMeta() });
  });

  // --- REQUIRED CONTRACT: Eval Token Endpoint ---
  const evalTokenSchema = z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().default('veg'),
    allergens: z.array(z.string()).optional().default([]),
    city: z.string().optional().default('Bengaluru'),
    budget: z.number().positive().optional(),
    default_budget: z.number().positive().optional(),
    address: z.string().optional(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    name: z.string().optional(),
  });

  app.post('/api/eval/token', (req, res) => {
    try {
      const body = evalTokenSchema.parse(req.body || {});
      const user = createUser({
        name: body.name || 'Eval Test User',
        diet: normalizeDiet(body.diet),
        allergens: normalizeAllergens(body.allergens),
        city: body.city,
        address: body.address,
        lat: body.lat,
        lng: body.lng,
        default_budget: body.budget ?? body.default_budget ?? 500,
        is_eval_user: true,
      });
      const token = issueToken(user.id, 'eval', CONFIG.EVAL_TOKEN_TTL_HOURS);
      res.status(201).json({
        token,
        user_id: user.id,
        profile: {
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          budget: user.default_budget,
        },
        mcp_endpoint: '/mcp',
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // --- M1: Auth & Profile ---
  const signupSchema = z.object({
    name: z.string().min(1).max(80),
    email: z.string().email(),
    password: z.string().min(6).max(128),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().default('veg'),
    allergens: z.array(z.string()).optional().default([]),
    city: z.string().optional().default('Bengaluru'),
    address: z.string().optional(),
    default_budget: z.number().positive().optional().default(500),
  });

  app.post('/api/auth/signup', (req, res) => {
    try {
      const body = signupSchema.parse(req.body);
      const exists = getDb()
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(body.email.trim().toLowerCase()) as { id: string } | undefined;
      if (exists) {
        res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
        return;
      }
      const user = createUser(body);
      const token = issueToken(user.id, 'web');
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const body = z
        .object({ email: z.string().email(), password: z.string().min(1) })
        .parse(req.body);
      const user = authenticateEmailPassword(body.email, body.password);
      if (!user) {
        res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
        return;
      }
      const token = issueToken(user.id, 'web');
      res.json({ token, user });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    if (req.bearerToken) revokeToken(req.bearerToken);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // Issue a dedicated long-lived MCP bearer token for Claude Desktop / Cursor / MCP Inspector
  app.post('/api/auth/mcp-token', requireAuth, (req, res) => {
    const token = issueToken(req.user!.id, 'mcp-client', 24 * 30);
    res.status(201).json({ token, mcp_endpoint: '/mcp' });
  });

  const profilePatchSchema = z.object({
    name: z.string().min(1).max(80).optional(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
    allergens: z.array(z.string()).optional(),
    city: z.string().optional(),
    address: z.string().min(3).max(200).optional(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    default_budget: z.number().positive().max(50000).optional(),
  });

  app.patch('/api/profile', requireAuth, (req, res) => {
    try {
      const patch = profilePatchSchema.parse(req.body);
      const updated = updateUserProfile(req.user!.id, patch);
      res.json({ user: updated });
    } catch (err) {
      handleError(err, res);
    }
  });

  // --- M2: Commerce API ---
  app.get('/api/restaurants', requireAuth, (req, res) => {
    try {
      const q = req.query;
      const restaurants = searchRestaurants(req.user!, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        veg_only: q.veg_only === 'true',
        jain_only: q.jain_only === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
        exclude_allergens:
          typeof q.exclude_allergens === 'string' && q.exclude_allergens
            ? q.exclude_allergens.split(',')
            : undefined,
        open_only: q.open_only === 'false' ? false : true,
        include_closed: q.include_closed === 'true',
        limit: q.limit ? Number(q.limit) : 40,
      });
      res.json({ count: restaurants.length, restaurants });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/restaurants/:id/menu', requireAuth, (req, res) => {
    try {
      const menu = getMenu(req.user!, String(req.params.id), {
        safe_only: req.query.safe_only === 'true',
        max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
      });
      res.json(menu);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/cart', requireAuth, (req, res) => {
    res.json(getCart(req.user!));
  });

  app.post('/api/cart/items', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(50).optional().default(1),
          replace_cart: z.boolean().optional().default(false),
        })
        .parse(req.body);
      res.json(addToCart(req.user!, body.dish_id, body.quantity, { replace_cart: body.replace_cart }));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.patch('/api/cart/items/:dishId', requireAuth, (req, res) => {
    try {
      const body = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body);
      res.json(updateCartItemQuantity(req.user!, String(req.params.dishId), body.quantity));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete('/api/cart/items/:dishId', requireAuth, (req, res) => {
    try {
      res.json(removeFromCart(req.user!, String(req.params.dishId)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete('/api/cart', requireAuth, (req, res) => {
    res.json(clearCart(req.user!));
  });

  app.post('/api/orders/preview', requireAuth, (req, res) => {
    try {
      res.json(previewOrder(req.user!));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/orders', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          confirmation_id: z.string().min(1),
          confirm_high_value: z.boolean().optional(),
          group_code: z.string().optional(),
        })
        .parse(req.body);
      res.status(201).json(
        placeOrder(req.user!, body.confirmation_id, {
          confirm_high_value: body.confirm_high_value,
          group_code: body.group_code,
        })
      );
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/orders', requireAuth, (req, res) => {
    res.json({ orders: listOrders(req.user!, 30) });
  });

  app.get('/api/orders/:id', requireAuth, (req, res) => {
    try {
      res.json(trackOrder(req.user!, String(req.params.id)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      res.json(cancelOrder(req.user!, String(req.params.id), reason));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/orders/:id/advance', requireAuth, (req, res) => {
    try {
      res.json(advanceOrderStatus(req.user!, String(req.params.id)));
    } catch (err) {
      handleError(err, res);
    }
  });

  // G3: Live order tracking over SSE
  app.get('/api/orders/:id/stream', requireAuth, (req, res) => {
    try {
      const orderId = String(req.params.id).toUpperCase();
      const order = trackOrder(req.user!, orderId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const send = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      send(order);

      const onUpdate = (updated: unknown) => {
        send(updated);
      };
      orderEvents.on(`order:${order.id}`, onUpdate);

      const keepAlive = setInterval(() => {
        res.write(': keepalive\n\n');
      }, 15000);

      req.on('close', () => {
        clearInterval(keepAlive);
        orderEvents.off(`order:${order.id}`, onUpdate);
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // G2 + Bonus: Suggestions & Preference Memory
  app.get('/api/suggestions', requireAuth, (req, res) => {
    res.json(getSmartSuggestions(req.user!));
  });

  app.get('/api/memory/usual', requireAuth, (req, res) => {
    res.json({ usual: getUserOrderMemory(req.user!) });
  });

  // --- Bonus: Group Orders via shareable link ---
  app.post('/api/group-orders', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          title: z.string().max(80).optional(),
          restaurant_id: z.string().optional(),
          enforce_host_diet: z.boolean().optional(),
        })
        .parse(req.body || {});
      const group = createGroupOrder(req.user!, body);
      res.status(201).json(group);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/group-orders/:code', (req, res) => {
    try {
      res.json(getGroupOrder(String(req.params.code)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/group-orders/:code/menu', (req, res) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      const pseudoUser = {
        id: 'guest',
        email: null,
        name: 'Guest',
        diet: group.diet_lock,
        allergens: group.allergens_lock,
        city: group.city,
        address: '',
        lat: 0,
        lng: 0,
        default_budget: 2000,
        is_eval_user: false,
        created_at: '',
      };
      if (group.restaurant_id) {
        res.json({ group, menu: getMenu(pseudoUser, group.restaurant_id, { safe_only: true }) });
      } else {
        res.json({
          group,
          restaurants: searchRestaurants(pseudoUser, { city: group.city, open_only: true, limit: 15 }),
        });
      }
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/group-orders/:code/items', (req, res) => {
    try {
      const body = z
        .object({
          participant_name: z.string().min(1).max(40),
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(20).optional().default(1),
        })
        .parse(req.body);
      res.status(201).json(
        addGroupOrderItem(String(req.params.code), body.participant_name, body.dish_id, body.quantity)
      );
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/group-orders/:code/checkout', requireAuth, (req, res) => {
    try {
      const cart = loadGroupIntoHostCart(req.user!, String(req.params.code));
      const preview = previewOrder(req.user!);
      res.json({ cart, preview });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/group-orders/:code/stream', (req, res) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`data: ${JSON.stringify(group)}\n\n`);
      const onUpdate = (updated: unknown) => {
        res.write(`data: ${JSON.stringify(updated)}\n\n`);
      };
      orderEvents.on(`group:${group.code}`, onUpdate);
      req.on('close', () => {
        orderEvents.off(`group:${group.code}`, onUpdate);
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // --- M4: Genie Web Agent (SSE streaming over real /mcp endpoint) ---
  app.get('/api/agent/conversations/:id', requireAuth, (req, res) => {
    const data = getConversationMessages(req.user!.id, String(req.params.id));
    if (!data) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Conversation not found.' });
      return;
    }
    res.json(data);
  });

  app.post('/api/agent/chat', requireAuth, async (req, res) => {
    try {
      const body = z
        .object({
          message: z.string().min(1).max(2000),
          conversation_id: z.string().optional(),
          stream: z.boolean().optional().default(true),
        })
        .parse(req.body);

      const baseUrl =
        options.selfBaseUrl ||
        `http://127.0.0.1:${CONFIG.PORT}`;

      if (!body.stream) {
        const result = await runGenieAgent({
          user: req.user!,
          bearerToken: req.bearerToken!,
          mcpBaseUrl: baseUrl,
          message: body.message,
          conversationId: body.conversation_id,
        });
        res.json(result);
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const emit = (event: { type: string; data: Record<string, unknown> }) => {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      };

      await runGenieAgent({
        user: req.user!,
        bearerToken: req.bearerToken!,
        mcpBaseUrl: baseUrl,
        message: body.message,
        conversationId: body.conversation_id,
        emit,
      });
      res.end();
    } catch (err) {
      if (res.headersSent) {
        res.write(
          `event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : 'Agent error' })}\n\n`
        );
        res.end();
      } else {
        handleError(err, res);
      }
    }
  });

  // --- M3: Remote Streamable HTTP MCP Endpoint ---
  app.all('/mcp', (req, res) => {
    handleMcpRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'MCP error' });
      }
    });
  });

  // --- Static built SPA (for production single-service deploy) ---
  const clientDist = path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Fallback error handler (Express 5)
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    handleError(err, res);
  });

  return app;
}

const isEntrypoint =
  process.argv[1] &&
  (path.resolve(process.argv[1]).toLowerCase().endsWith(path.join('server', 'index.ts').toLowerCase()) ||
    path.resolve(process.argv[1]).toLowerCase().endsWith(path.join('server', 'index.js').toLowerCase()));

if (isEntrypoint) {
  const app = createApp();
  app.listen(CONFIG.PORT, CONFIG.HOST, () => {
    console.log(`Twiggy Genie server listening on http://localhost:${CONFIG.PORT}`);
    console.log(`  MCP endpoint:   http://localhost:${CONFIG.PORT}/mcp`);
    console.log(`  Eval token API: POST http://localhost:${CONFIG.PORT}/api/eval/token`);
    console.log(`  Agent engine:   ${getActiveEngineLabel()}`);
  });
}
