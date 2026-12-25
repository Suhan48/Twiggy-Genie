# Twiggy Genie

Order food from any AI assistant over **MCP (Streamable HTTP)** or directly in Twiggy's own streaming web chat, backed by server-side diet, allergen, budget, confirmation, and prompt-injection guardrails.

Built for the **India AI Open Round 2 — AI Engineer (Build)** challenge using the official `twiggy_genie_v1` dataset (**120 restaurants**, **3,000 dishes** across 6 Indian cities, preserving exact IDs `R001`–`R120` and `D0001`–`D3000`).

---

## Live deployment

- **Web App:** `https://twiggy-geniee.vercel.app/` (frontend on Vercel; `/api/*` and `/mcp` proxy transparently to the single-instance Render backend for persistent sessions, carts, orders, and SSE streaming)
- **Remote MCP endpoint:** `https://twiggy-geniee.vercel.app/mcp` (`Authorization: Bearer <TOKEN>`)
- **Eval token API:** `POST https://twiggy-geniee.vercel.app/api/eval/token`
- **Health check:** `GET https://twiggy-geniee.vercel.app/api/health`

*(Note: the free-tier backend may take ~30–50 seconds to wake after ~15 minutes of inactivity.)*

---

## Quick start (zero external DB required)

Requires **Node.js >= 22.5** (uses pure-WebAssembly `sql.js` with zero native build dependencies; a mirror Postgres schema is included in [`schema.postgres.sql`](./schema.postgres.sql) for Neon / Supabase).

```bash
npm install
npm run build
npm start
```

Open **http://localhost:3001**. On first boot, the server automatically seeds all 120 restaurants, 3,000 dishes, and a demo account:

- **Demo sandbox account:** `demo@twiggy.in` / `demo1234` (clearly labeled `DEMO` — Veg, no peanut, Bengaluru, 2 past orders for “your usual” memory)

## Real vs. simulated components

Twiggy Genie implements real security and verification controls while clearly disclosing what runs as a simulation model when external paid services are not attached:

| Area | Mode | Details |
| --- | --- | --- |
| Password auth & sessions | **Real** | Salted `scrypt`, SHA-256 hashed CSPRNG bearer tokens, `HttpOnly; SameSite=Lax` cookies, CSRF `Origin` checks, security headers |
| Verification & OTP security | **Real** | Strong password policy (8+ chars, letter + digit), SHA-256 hashed 6-digit OTPs, 10m TTL, 5-attempt cap, resend cooldown |
| Abuse protection & auditing | **Real** | Route-scoped rate limiting, 5-failure temporary account lockout (`423`), password reset session revocation, device/MCP token revocation, security audit log |
| MCP server & guardrails | **Real** | Stateless Streamable HTTP `/mcp` (Bearer-only), code-level allergen/diet/closed/high-value/injection checks, single-use `confirmation_id` bound to `cart_hash` |
| Email & SMS OTP delivery | **Simulated** (until `SMTP_HOST` / `SMS_GATEWAY_URL` are set) | Dispatched to the in-app **Simulated Inbox** tagged `SIMULATED` |
| Order status lifecycle | **Simulated** | Timer-driven simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) + manual advance button |
| Checkout payments | **Simulated** | `UPI (Sim)`, `Card (Sim)` (`REFUNDED_SIM` on cancel), or `COD` — no real money charged |
| Weather & travel ETA | **Live + Simulated** | Open-Meteo live city weather advisories (with fallback) and Haversine-based travel ETA formula (`prep_minutes + travel_minutes`) |
| Agent reasoning brain | **Live LLM or Simulated Planner** | Uses `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` when set, otherwise `deterministic-planner` |

For development with hot reload:

```bash
npm run dev
```

- Web UI (Vite): `http://localhost:5173`
- API + MCP server: `http://localhost:3001` (`/api/*`, `/mcp`)

### Optional LLM configuration

Copy `.env.example` to `.env` and set any one key to run live LLM tool-calling over `/mcp`:

- `GEMINI_API_KEY` (default model: `gemini-3.5-flash-lite`)
- `GROQ_API_KEY` (default model: `qwen/qwen3.8-27b`, with automatic failover to `openai/gpt-oss-120b` / `openai/gpt-oss-20b`)
- `OPENROUTER_API_KEY` (`openai/gpt-4o-mini`)
- `OPENAI_API_KEY` (`gpt-4o-mini`)

Without an API key, Genie uses the deterministic multi-turn English/Hinglish planner (`src/server/agent/planner.ts`) over the exact same Streamable HTTP MCP client and server tools.

---

## Getting a test token (automated tests & MCP clients)

Create a fresh isolated user and Bearer token via `POST /api/eval/token`:

```bash
curl -X POST https://twiggy-geniee.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:

```json
{
  "token": "twg_...",
  "user_id": "usr_eval_...",
  "profile": {
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "address": "42 Indiranagar 100ft Rd, Bengaluru",
    "budget": 500
  },
  "mcp_endpoint": "/mcp"
}
```

Supported `diet` values: `veg`, `jain`, `eggetarian`, `nonveg`.
Allergen aliases are normalized automatically (`peanuts` → `peanut`, `nuts`/`cashew`/`almond` → `tree_nut`, `milk`/`paneer` → `dairy`, `prawns`/`shrimp` → `shellfish`, `wheat` → `gluten`, `soya` → `soy`, `eggs` → `egg`).

You can also generate a 30-day personal MCP token from the **Profile & MCP** button in the web UI.

---

## Connecting real MCP clients

Remote MCP endpoint (stateless **Streamable HTTP**): `POST /mcp` with `Authorization: Bearer <TOKEN>`.

### Claude Desktop / Cursor config

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-geniee.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN"
      }
    }
  }
}
```

### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Select **Streamable HTTP**, set URL to `https://twiggy-geniee.vercel.app/mcp` (or `http://localhost:3001/mcp` locally), and add header `Authorization: Bearer twg_YOUR_TOKEN`.

### Exposed MCP tools

All required tools carry typed Zod `inputSchema` and `outputSchema`:

| Tool | Purpose | Guardrails / Rules |
| --- | --- | --- |
| `search_restaurants` | Filter by query, city, cuisine, diet, allergens, price, spice, rating, ETA | Excludes closed restaurants by default; returns sanitized descriptions + `injection_detected` |
| `get_menu` | Menu for a restaurant (`R001`, etc.) | Annotates every dish with `eta_minutes`, `safe_for_user`, and `safety_issues` |
| `add_to_cart` | Add dish + quantity to user cart | Hard-blocks closed restaurants, diet violations, and user allergens |
| `view_cart` | Inspect cart items, totals, delivery fee, tax, ETA | Flags budget and `> ₹2,000` high-value warnings |
| `preview_order` | Re-validates cart and issues single-use `confirmation_id` | 5-minute TTL, bound to SHA-256 `cart_hash`, sets `requires_high_value_ack` above ₹2,000 |
| `place_order` | Places order and starts status simulator | Requires valid, unexpired, unused `confirmation_id` + `confirm_high_value: true` above ₹2,000 |
| `track_order` | Live order status and history | Enforces strict user ownership (`403` across users) |
| `cancel_order` | Cancel order before `OUT_FOR_DELIVERY` | Enforces strict user ownership and lifecycle state checks |

Companion tools: `update_cart_item`, `remove_from_cart`, `clear_cart`, `get_profile`, `get_order_history`, `get_suggestions`.

---

## Evaluation results (M6)

Reproduce anytime with:

```bash
npm run evals
```

Or run against a live deployment:

```bash
TARGET_URL=https://your-deployed-url npm run evals
```

Latest run saved to [`evals/latest-report.json`](./evals/latest-report.json):

| Metric | Value |
| --- | --- |
| Engine | `deterministic-planner` (no LLM API key set in local env) |
| Intents passed | **40 / 40 (100.0%)** |
| Constraint violations | **0** |
| Avg tool calls / intent | **2.38** |
| Latency (avg / p50 / p95) | **35.3 ms / 32 ms / 70 ms** |
| Total cost (USD) | **$0.000000** (local deterministic planner; token-based cost is logged automatically when an LLM key is configured) |
| MCP red-team suite (hidden-style checks) | **15 / 15 passed** |

### First-run eval failures & what changed

The first eval run scored **37/40 (92.5%)** with 3 real failures:

- `#05` (`order 10 paneer biryanis for the office` in Pune) failed because `Paneer Biryani` only exists in Chennai, Hyderabad, and Mumbai in the dataset, so exact-phrase search returned 0 results and skipped adding the 10-item high-value preview (`> ₹2,000`).
- `#15` and `#29` (`chicken biryani for two` in Delhi and Pune) failed for the same reason: `Hyderabadi Chicken Biryani` is absent in Delhi and Pune.

**Fix:** Added compound-dish fallback matching in `src/server/agent/planner.ts` that splits unavailable dish phrases (`paneer biryani` → `paneer`/`biryani`, `chicken biryani` → `chicken`) while keeping all diet, allergen, and open-restaurant filters enforced, and discloses the substitution explicitly in the preview reply. Re-running moved results to **40/40 (100%)**.

---

## Automated tests

```bash
npm run typecheck
npm test
```

`tests/api-and-mcp.test.ts` covers **11 integration tests across 5 suites**:
- Strong password policy, signup + email OTP verification, `HttpOnly; SameSite=Lax` cookie auth, CSRF Origin blocking, security headers, `/mcp` rejecting cookie-only auth, simulated inbox, and `simulation_status` health payload
- Passwordless mobile OTP signup/login, MCP token creation + individual revocation, brute-force account lockout (`423`), password reset unlocking + revoking prior sessions, and security audit log events
- Cross-user cart/order/confirmation isolation and simulated payment + refund state (`PAID_SIM` → `REFUNDED_SIM`)
- Closed-restaurant blocking (`R013`), ETA formula verification (`prep_minutes + travel_minutes`), full order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`), and cancel guards
- Unauthenticated `/mcp` returning `401`, all 8 required tools listed, fake/expired/reused/stale-cart confirmation IDs rejected
- Diet (`jain`/`veg`/`eggetarian`), allergen + alias (`nuts`, `gluten`, `tree_nut`), high-value (`> ₹2,000`) double-confirm, and sanitization across all 8 poisoned restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`)
- Multi-turn Genie conversation (`"something nice"` → order preview → `"make it two"` → `"yes"`) and host-locked group orders

---

## Core, good-to-have & bonus features

- **M1–M6:** Full auth, per-user isolation, Commerce API, ETA calculator, order simulator, Streamable HTTP MCP server, multi-turn Genie agent using the real MCP client, code-level guardrails, and reproducible evals.
- **G1:** Streaming SSE chat with expandable inline MCP tool-call trace (arguments, duration ms, blocked guardrail badges).
- **G2:** Order-history memory (`get_suggestions` / `get_order_history`) powering one-click **“Reorder usual”**.
- **G3:** Live order tracking pushed over SSE (`/api/orders/:id/stream`) both inline inside the chat thread and in the **Orders** tab.
- **Bonus — Voice ordering:** Web Speech API microphone input (`en-IN`) and read-aloud replies in the chat composer.
- **Bonus — Hinglish:** Understands phrases like `"kuch spicy dikhao under 300"`, `"do plate kar do"`, `"kam mirchi"`, `"jaldi"`, `"meetha"`, `"haan order kar do"`.
- **Bonus — Group orders:** Create a shareable link (`/?group=CODE`) where friends add items live over SSE; the host's diet and allergen locks apply to every friend's pick automatically.
- **Bonus — Time-of-day & weather-aware suggestions:** Contextual meal-slot prompts and city weather advisories in the chat home view.

---

## Docker deployment

```bash
docker build -t twiggy-genie .
docker run -p 3001:3001 twiggy-genie
```

A `render.yaml` blueprint is included for one-click deployment on Render (health check: `/api/health`).

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for system diagrams, confirmation ID mechanics, guardrail design, and walkthrough notes.
