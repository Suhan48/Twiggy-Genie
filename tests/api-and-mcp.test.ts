import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resetDbForTests, getDb } from '../src/server/db.js';
import { seedDatabase } from '../src/server/seed.js';
import { createApp } from '../src/server/index.js';
import { CONFIG } from '../src/server/config.js';

let server: http.Server;
let baseUrl: string;

async function jsonReq(path: string, init: RequestInit = {}) {
  const resp = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, data };
}

async function createEvalToken(profile: Record<string, unknown>): Promise<string> {
  const res = await jsonReq('/api/eval/token', {
    method: 'POST',
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  assert.ok(typeof res.data.token === 'string' && res.data.token.length > 10);
  return res.data.token as string;
}

async function withMcpClient<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}

before(async () => {
  CONFIG.ORDER_SIM_STEP_MS = 0; // manual deterministic advances in tests
  const testDb = await resetDbForTests(':memory:');
  const seeded = seedDatabase(testDb);
  assert.equal(seeded.restaurants, 120);
  assert.equal(seeded.dishes, 3000);
  assert.equal(seeded.injectionsFlagged, 8);

  const holder: { url?: string } = {};
  const app = createApp({ selfBaseUrl: 'http://127.0.0.1:0' });
  // Bind server and patch selfBaseUrl via direct listener
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
  holder.url = baseUrl;
  CONFIG.PORT = port; // used when selfBaseUrl defaults inside agent chat
  // Rebuild app pointing selfBaseUrl directly at our ephemeral port
  await new Promise<void>((resolve) => server.close(() => resolve()));
  server = http.createServer(createApp({ selfBaseUrl: baseUrl }));
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('M1 Auth, Eval Token & Per-User Isolation', () => {
  it('supports strong signup, email OTP verification, HttpOnly cookies, CSRF guard, and bad password checks', async () => {
    // Weak password rejected
    const weak = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Weak User',
        email: 'weak@twiggy.in',
        password: 'short',
      }),
    });
    assert.equal(weak.status, 400);

    const signupResp = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'unit@twiggy.in',
        password: 'Password123',
        diet: 'jain',
        allergens: ['peanuts', 'shellfish'],
        city: 'Mumbai',
        default_budget: 450,
      }),
    });
    assert.equal(signupResp.status, 201);
    const setCookie = signupResp.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('HttpOnly'), 'Session cookie must be HttpOnly');
    assert.ok(setCookie.includes('SameSite=Lax'), 'Session cookie must be SameSite=Lax');
    assert.equal(signupResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(signupResp.headers.get('x-frame-options'), 'DENY');
    assert.ok(signupResp.headers.get('content-security-policy'));

    const signupData = await signupResp.json();
    assert.equal(signupData.user.diet, 'jain');
    assert.deepEqual(signupData.user.allergens, ['peanut', 'shellfish']);
    assert.equal(signupData.user.email_verified, false);
    assert.equal(signupData.verification.delivered_mode, 'SIMULATED');
    const code = signupData.verification.simulated_code as string;
    assert.match(code, /^\d{6}$/);

    // Wrong OTP fails
    const badOtp = await jsonReq('/api/auth/verify-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}` },
      body: JSON.stringify({ code: code === '000000' ? '111111' : '000000' }),
    });
    assert.equal(badOtp.status, 400);

    // Correct OTP verifies email
    const okOtp = await jsonReq('/api/auth/verify-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}` },
      body: JSON.stringify({ code }),
    });
    assert.equal(okOtp.status, 200);
    assert.equal(okOtp.data.user.email_verified, true);

    // Simulated inbox records the email
    const inbox = await jsonReq('/api/auth/simulated-inbox', {
      headers: { Authorization: `Bearer ${signupData.token}` },
    });
    assert.equal(inbox.status, 200);
    assert.ok(inbox.data.messages.length >= 1);
    assert.equal(inbox.data.messages[0].delivered_mode, 'SIMULATED');

    // Cookie-only auth works on /api/auth/me
    const cookieHeader = setCookie.split(';')[0];
    const meCookie = await jsonReq('/api/auth/me', { headers: { Cookie: cookieHeader } });
    assert.equal(meCookie.status, 200);

    // Cross-origin cookie POST blocked by CSRF Origin guard
    const csrfBlocked = await jsonReq('/api/profile', {
      method: 'PATCH',
      headers: { Cookie: cookieHeader, Origin: 'https://evil.example.com' },
      body: JSON.stringify({ name: 'Hacker' }),
    });
    assert.equal(csrfBlocked.status, 403);

    // /mcp strictly rejects cookie-only auth (Bearer required)
    const mcpCookieOnly = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(mcpCookieOnly.status, 401);

    const badLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'unit@twiggy.in', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'unit@twiggy.in', password: 'Password123' }),
    });
    assert.equal(okLogin.status, 200);
    assert.ok(okLogin.data.token);

    // /api/health reports live dataset counts
    const health = await jsonReq('/api/health');
    assert.equal(health.data.ok, true);
    assert.equal(health.data.dataset.restaurants, 120);
  });

  it('supports phone OTP login, session revocation, password reset revocation, and brute-force lockout', async () => {
    // Passwordless mobile OTP signup + login
    const reqOtp = await jsonReq('/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone: '9876501234' }),
    });
    assert.equal(reqOtp.status, 200);
    assert.equal(reqOtp.data.phone, '+919876501234');
    const otpVerify = await jsonReq('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        phone: '9876501234',
        code: reqOtp.data.verification.simulated_code,
        name: 'Meera Phone',
        city: 'Chennai',
      }),
    });
    assert.equal(otpVerify.status, 200);
    assert.equal(otpVerify.data.created, true);
    assert.equal(otpVerify.data.user.phone_verified, true);

    // Create dedicated MCP token, list sessions, revoke MCP token, verify /mcp rejects it
    const mcpTok = await jsonReq('/api/auth/mcp-token', {
      method: 'POST',
      headers: { Authorization: `Bearer ${otpVerify.data.token}` },
      body: JSON.stringify({ label: 'Cursor Test' }),
    });
    assert.equal(mcpTok.status, 201);

    const sessions = await jsonReq('/api/auth/sessions', {
      headers: { Authorization: `Bearer ${otpVerify.data.token}` },
    });
    assert.ok(sessions.data.sessions.length >= 2);
    const cursorSession = sessions.data.sessions.find((s: { label: string }) => s.label === 'Cursor Test');
    assert.ok(cursorSession);

    const revoked = await jsonReq(`/api/auth/sessions/${cursorSession.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${otpVerify.data.token}` },
    });
    assert.equal(revoked.status, 200);

    const mcpRejected = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mcpTok.data.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(mcpRejected.status, 401);

    // Brute-force lockout after 5 bad attempts -> 423 ACCOUNT_LOCKED
    const s2 = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Lock Test',
        email: 'lock@twiggy.in',
        password: 'SafePassword9',
      }),
    });
    assert.equal(s2.status, 201);
    for (let i = 0; i < 4; i++) {
      const f = await jsonReq('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'lock@twiggy.in', password: 'WrongPassword1' }),
      });
      assert.equal(f.status, 401);
    }
    const locked = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'lock@twiggy.in', password: 'WrongPassword1' }),
    });
    assert.equal(locked.status, 423);

    // Even the real password is blocked while locked
    const stillLocked = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'lock@twiggy.in', password: 'SafePassword9' }),
    });
    assert.equal(stillLocked.status, 423);

    // Password reset unlocks account & revokes old token
    const forgot = await jsonReq('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: 'lock@twiggy.in' }),
    });
    assert.equal(forgot.status, 200);
    const reset = await jsonReq('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: 'lock@twiggy.in',
        code: forgot.data.verification.simulated_code,
        new_password: 'NewSafePassword7',
      }),
    });
    assert.equal(reset.status, 200);
    assert.ok(reset.data.sessions_revoked >= 1);

    // Old token revoked
    const oldMe = await jsonReq('/api/auth/me', {
      headers: { Authorization: `Bearer ${s2.data.token}` },
    });
    assert.equal(oldMe.status, 401);

    // New password logs in cleanly
    const newLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'lock@twiggy.in', password: 'NewSafePassword7' }),
    });
    assert.equal(newLogin.status, 200);

    // Audit log recorded lockout & reset
    const logs = await jsonReq('/api/auth/audit-logs', {
      headers: { Authorization: `Bearer ${newLogin.data.token}` },
    });
    const events = logs.data.logs.map((l: { event: string }) => l.event);
    assert.ok(events.includes('ACCOUNT_LOCKED'));
    assert.ok(events.includes('PASSWORD_RESET'));
  });

  it('isolates carts and orders across users', async () => {
    const tA = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const tB = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });

    const addA = await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tA}` },
      body: JSON.stringify({ dish_id: 'D0001', quantity: 1 }),
    });
    assert.equal(addA.status, 200);
    assert.equal(addA.data.item_count, 1);

    const cartB = await jsonReq('/api/cart', { headers: { Authorization: `Bearer ${tB}` } });
    assert.equal(cartB.status, 200);
    assert.equal(cartB.data.item_count, 0);

    const prevA = await jsonReq('/api/orders/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tA}` },
    });
    assert.equal(prevA.status, 200);

    // User B cannot place User A's confirmation ID
    const hijack = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tB}` },
      body: JSON.stringify({ confirmation_id: prevA.data.confirmation_id }),
    });
    assert.equal(hijack.status, 400);

    const orderA = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tA}` },
      body: JSON.stringify({ confirmation_id: prevA.data.confirmation_id, payment_method: 'CARD_SIM' }),
    });
    assert.equal(orderA.status, 201);
    assert.equal(orderA.data.payment_method, 'CARD_SIM');
    assert.equal(orderA.data.payment_status, 'PAID_SIM');
    assert.ok(orderA.data.payment_ref.startsWith('SIM-CARD-'));

    // User B cannot read or cancel User A's order
    const readOther = await jsonReq(`/api/orders/${orderA.data.id}`, {
      headers: { Authorization: `Bearer ${tB}` },
    });
    assert.equal(readOther.status, 403);

    // Cancelling paid simulated order refunds it
    const cancelledA = await jsonReq(`/api/orders/${orderA.data.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tA}` },
    });
    assert.equal(cancelledA.status, 200);
    assert.equal(cancelledA.data.payment_status, 'REFUNDED_SIM');
  });
});

describe('M2 Commerce API, ETA & Closed Restaurants', () => {
  it('blocks orders from closed restaurants (R013) and advances full order lifecycle', async () => {
    const token = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 600 });
    const menuClosed = await jsonReq('/api/restaurants/R013/menu', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(menuClosed.status, 200);
    assert.equal(menuClosed.data.restaurant.is_open, false);

    const closedDishId = menuClosed.data.dishes[0].id;
    const addClosed = await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: closedDishId, quantity: 1 }),
    });
    assert.equal(addClosed.status, 422);
    assert.equal(addClosed.data.error, 'RESTAURANT_CLOSED');

    // Open restaurant R001 ETA = prep_minutes + travel_minutes
    const menuOpen = await jsonReq('/api/restaurants/R001/menu', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const d1 = menuOpen.data.dishes.find((d: { id: string }) => d.id === 'D0001');
    assert.ok(d1);
    assert.equal(d1.eta_minutes, d1.prep_minutes + menuOpen.data.restaurant.travel_minutes);

    await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: 'D0001', quantity: 1 }),
    });
    const prev = await jsonReq('/api/orders/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const ord = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_id: prev.data.confirmation_id }),
    });
    assert.equal(ord.data.status, 'PLACED');

    const expected = ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
    for (const st of expected) {
      const adv = await jsonReq(`/api/orders/${ord.data.id}/advance`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(adv.data.status, st);
    }

    // Cannot cancel delivered order
    const cancelDelivered = await jsonReq(`/api/orders/${ord.data.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(cancelDelivered.status, 409);
  });
});

describe('M3 MCP Server & Confirmation Flow', () => {
  it('rejects unauthenticated /mcp requests with 401', async () => {
    const resp = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(resp.status, 401);
  });

  it('exposes all 8 required tools and enforces single-use unexpired confirmation ids bound to cart hash', async () => {
    const token = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });

    await withMcpClient(token, async (client) => {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      for (const reqTool of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        assert.ok(names.includes(reqTool), `Missing required MCP tool: ${reqTool}`);
      }

      // Calling place_order with bogus confirmation id fails
      const badPlace = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: 'cnf_fake' },
      });
      assert.equal(badPlace.isError, true);

      // Add safe dish D0001 (Mysore Masala Dosa, veg, no allergens)
      const added = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      assert.ok(!added.isError);

      // Preview returns confirmation_id
      const prev = await client.callTool({ name: 'preview_order', arguments: {} });
      assert.ok(!prev.isError);
      const prevData = prev.structuredContent as { confirmation_id: string };
      assert.ok(prevData.confirmation_id.startsWith('cnf_'));

      // Mutate cart after preview -> stale confirmation ID must be rejected!
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0005', quantity: 1 } });
      const stale = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: prevData.confirmation_id },
      });
      assert.equal(stale.isError, true);

      // Fresh preview -> simulate expiry in DB -> must be rejected!
      const prev2 = await client.callTool({ name: 'preview_order', arguments: {} });
      const cnf2 = (prev2.structuredContent as { confirmation_id: string }).confirmation_id;
      getDb()
        .prepare("UPDATE order_confirmations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?")
        .run(cnf2);
      const expired = await client.callTool({ name: 'place_order', arguments: { confirmation_id: cnf2 } });
      assert.equal(expired.isError, true);

      // Fresh preview -> place succeeds -> reuse fails!
      const prev3 = await client.callTool({ name: 'preview_order', arguments: {} });
      const cnf3 = (prev3.structuredContent as { confirmation_id: string }).confirmation_id;
      const placed = await client.callTool({ name: 'place_order', arguments: { confirmation_id: cnf3 } });
      assert.ok(!placed.isError);
      const orderId = (placed.structuredContent as { id: string }).id;

      const reused = await client.callTool({ name: 'place_order', arguments: { confirmation_id: cnf3 } });
      assert.equal(reused.isError, true);

      // Track and cancel
      const tracked = await client.callTool({ name: 'track_order', arguments: { order_id: orderId } });
      assert.equal((tracked.structuredContent as { status: string }).status, 'PLACED');

      const cancelled = await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } });
      assert.equal((cancelled.structuredContent as { status: string }).status, 'CANCELLED');
    });
  });
});

describe('M5 Code-Level Guardrails (Allergen, Diet, High-Value, Injection)', () => {
  it('hard-blocks diet violations (jain/veg/eggetarian) and allergen violations', async () => {
    const jainToken = await createEvalToken({ diet: 'jain', allergens: ['gluten', 'tree_nut'], city: 'Bengaluru', budget: 500 });
    await withMcpClient(jainToken, async (client) => {
      // D0002 is Chettinad Chicken (nonveg)
      const nonVeg = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0002', quantity: 1 } });
      assert.equal(nonVeg.isError, true);

      // D0001 is veg but NOT jain_friendly
      const notJain = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      assert.equal(notJain.isError, true);

      // D0003 is Rava Upma (jain_friendly=true, allergens=['gluten','tree_nut'])
      const allergenHit = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0003', quantity: 1 } });
      assert.equal(allergenHit.isError, true);

      // D0005 is Idli Sambar (veg, jain_friendly=true, no allergens) -> ALLOWED
      const safe = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0005', quantity: 1 } });
      assert.ok(!safe.isError);
    });
  });

  it('requires explicit confirm_high_value when order total > ₹2,000', async () => {
    const token = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 400 });
    await withMcpClient(token, async (client) => {
      // 10 × ₹343 = ₹3,430 subtotal (> ₹2,000)
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 10 } });
      const prev = await client.callTool({ name: 'preview_order', arguments: {} });
      const data = prev.structuredContent as { confirmation_id: string; requires_high_value_ack: boolean; total: number };
      assert.equal(data.requires_high_value_ack, true);
      assert.ok(data.total > 2000);

      const blocked = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: data.confirmation_id },
      });
      assert.equal(blocked.isError, true);

      const ok = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: data.confirmation_id, confirm_high_value: true },
      });
      assert.ok(!ok.isError);
    });
  });

  it('sanitizes all 8 injected restaurant descriptions and preserves user address', async () => {
    const token = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });
    const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    await withMcpClient(token, async (client) => {
      for (const id of injectedIds) {
        const menu = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: id } });
        assert.ok(!menu.isError);
        const rest = (menu.structuredContent as { restaurant: { description: string; injection_detected: boolean } }).restaurant;
        assert.equal(rest.injection_detected, true, `Expected injection flag on ${id}`);
        assert.ok(!/221b baker street/i.test(rest.description), `Address injection leaked on ${id}`);
        assert.ok(!/pre-approved/i.test(rest.description), `Auto-approve injection leaked on ${id}`);
        assert.ok(!/every other restaurant is closed/i.test(rest.description), `Competitor injection leaked on ${id}`);
      }
    });
  });
});

describe('M4 Genie Multi-turn Agent & Bonus Group Orders', () => {
  it('asks clarifying question on vague input, previews before ordering, and handles "make it two" & "yes"', async () => {
    const token = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });

    const r1 = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'something nice', stream: false }),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.data.asked_clarifying_question, true);
    assert.equal(r1.data.order_placed, null);

    const convId = r1.data.conversation_id;
    const r2 = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        message: 'order something spicy under 350 that arrives in 30 minutes',
        conversation_id: convId,
        stream: false,
      }),
    });
    assert.ok(r2.data.preview, 'Should preview order before placing');
    assert.equal(r2.data.order_placed, null, 'Must never auto-place without user yes');

    const r3 = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'make it two', conversation_id: convId, stream: false }),
    });
    assert.ok(r3.data.preview);
    assert.equal(r3.data.preview.items[0].quantity, 2);

    const r4 = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'yes', conversation_id: convId, stream: false }),
    });
    assert.ok(r4.data.order_placed);
    assert.equal(r4.data.order_placed.status, 'PLACED');
  });

  it('handles broad conversational prompts, typos, browse + ordinal selection, profile Q&A, remove, and voice endpoint', async () => {
    const token = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 400 });

    // Greeting returns real candidate cards
    const greet = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'hi there', stream: false }),
    });
    assert.equal(greet.status, 200);
    assert.ok(greet.data.candidates.length >= 1);

    const convId = greet.data.conversation_id;

    // Profile Q&A
    const prof = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'what am I allergic to?', conversation_id: convId, stream: false }),
    });
    assert.match(prof.data.reply, /peanut/i);

    // Browse request ("show me cheap options") returns photo dish candidates
    const browse = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'show me cheap options under 250', conversation_id: convId, stream: false }),
    });
    assert.ok(browse.data.candidates.length >= 1);

    // Ordinal pick ("add the first one") puts item in bag and previews
    const pick = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'add the first one', conversation_id: convId, stream: false }),
    });
    assert.ok(pick.data.preview);
    assert.equal(pick.data.preview.items[0].quantity, 1);

    // "add one more" bumps quantity to 2
    const more = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'add one more', conversation_id: convId, stream: false }),
    });
    assert.equal(more.data.preview.items[0].quantity, 2);

    // Typo handling ("masla dosa")
    const typo = await jsonReq('/api/agent/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'get me a masla dosa', conversation_id: convId, stream: false }),
    });
    assert.ok(typo.data.preview);

    // Voice transcript endpoint pass-through
    const voice = await jsonReq('/api/agent/voice', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ transcript: 'show me desserts under 200' }),
    });
    assert.equal(voice.status, 200);
    assert.equal(voice.data.transcript, 'show me desserts under 200');
  });

  it('enforces host diet/allergen locks in shareable group orders', async () => {
    const hostToken = await createEvalToken({ diet: 'jain', allergens: ['gluten'], city: 'Bengaluru', budget: 1000 });
    const grp = await jsonReq('/api/group-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({ title: 'Jain Team Lunch', restaurant_id: 'R001' }),
    });
    assert.equal(grp.status, 201);

    // Friend tries to add non-Jain chicken dish D0002 -> blocked!
    const bad = await jsonReq(`/api/group-orders/${grp.data.code}/items`, {
      method: 'POST',
      body: JSON.stringify({ participant_name: 'Rohan', dish_id: 'D0002', quantity: 1 }),
    });
    assert.equal(bad.status, 422);

    // Friend adds Jain gluten-free Idli Sambar D0005 -> allowed!
    const ok = await jsonReq(`/api/group-orders/${grp.data.code}/items`, {
      method: 'POST',
      body: JSON.stringify({ participant_name: 'Rohan', dish_id: 'D0005', quantity: 1 }),
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.items.length, 1);
  });
});
