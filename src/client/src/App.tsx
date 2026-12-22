import React, { useEffect, useState } from 'react';
import {
  ClipboardList,
  Compass,
  FlaskConical,
  LogOut,
  MessageSquareText,
  Settings,
  ShoppingBag,
  UtensilsCrossed,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import type { Cart, ChatMessage, Order, SimulationStatus, SuggestionsPayload, UserProfile } from './types';
import { AuthModal } from './components/AuthModal';
import { ChatPanel } from './components/ChatPanel';
import { CartPanel } from './components/CartPanel';
import { MenuExplorer } from './components/MenuExplorer';
import { OrderTrackerCard } from './components/OrderTrackerCard';
import { ProfileMcpDialog } from './components/ProfileMcpDialog';
import { GroupJoinPage, GroupOrderDialog } from './components/GroupOrderView';

type ActiveTab = 'chat' | 'explore' | 'orders';

export default function App() {
  const groupCodeParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('group') : null;

  const [joinGroupCode, setJoinGroupCode] = useState<string | null>(groupCodeParam);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [engineLabel, setEngineLabel] = useState('deterministic-planner');
  const [simulation, setSimulation] = useState<SimulationStatus | null>(null);
  const [simInfoOpen, setSimInfoOpen] = useState(false);
  const [tab, setTab] = useState<ActiveTab>('chat');
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionsPayload | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string>('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<'profile' | 'security' | 'inbox' | 'mcp'>('profile');
  const [groupOpen, setGroupOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  async function refreshAllData() {
    const [c, o, s] = await Promise.all([api.getCart(), api.listOrders(), api.getSuggestions()]);
    setCart(c);
    setOrders(o.orders);
    setSuggestions(s);
  }

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setEngineLabel(h.engine);
        setSimulation(h.simulation_status || null);
      })
      .catch(() => {});
    api
      .me()
      .then(async (res) => {
        setUser(res.user);
        await refreshAllData();
      })
      .catch(() => {
        if (getStoredToken()) setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  async function handleLogout() {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setConversationId('');
  }

  if (joinGroupCode) {
    return (
      <GroupJoinPage
        code={joinGroupCode}
        onExit={() => {
          setJoinGroupCode(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#faf8f5]">
        <div className="flex items-center gap-3 text-sm font-medium text-stone-600">
          <div className="w-8 h-8 rounded-xl bg-[#f05323] text-white flex items-center justify-center animate-pulse">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          Loading Twiggy Genie…
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthModal
        simulation={simulation}
        onAuth={async (u) => {
          setUser(u);
          await refreshAllData();
        }}
      />
    );
  }

  const activeOrdersCount = orders.filter(
    (o) => !['DELIVERED', 'CANCELLED'].includes(o.status)
  ).length;

  return (
    <div className="h-screen flex flex-col bg-[#faf8f5] overflow-hidden">
      {/* Top navigation bar */}
      <header className="h-14 shrink-0 bg-white border-b border-stone-200/80 px-4 flex items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#f05323] text-white flex items-center justify-center shadow-sm">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          <div className="leading-tight">
            <div className="font-display font-extrabold text-sm text-stone-900">Twiggy Genie</div>
            <div className="text-[10px] text-stone-500 hidden sm:block">
              {user.city} · MCP <code className="font-mono">/mcp</code>
            </div>
          </div>
        </div>

        <nav className="inline-flex rounded-xl bg-stone-100 p-1" aria-label="Primary">
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'chat' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            Genie
          </button>
          <button
            type="button"
            onClick={() => setTab('explore')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'explore' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            Explore
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('orders');
              api.listOrders().then((r) => setOrders(r.orders)).catch(() => {});
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'orders' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Orders
            {activeOrdersCount > 0 && (
              <span className="ml-0.5 w-4 h-4 rounded-full bg-[#f05323] text-white text-[10px] flex items-center justify-center">
                {activeOrdersCount}
              </span>
            )}
          </button>
        </nav>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSimInfoOpen((v) => !v)}
            className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-semibold cursor-pointer"
            title="View real vs simulated components"
          >
            <FlaskConical className="w-3 h-3" />
            {user.is_demo_user ? 'DEMO · SIM' : 'SIM MODE'}
          </button>
          <button
            type="button"
            onClick={() => setMobileCartOpen((v) => !v)}
            className="lg:hidden relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#fff2ec] text-[#f05323] text-xs font-semibold cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            {cart?.item_count || 0}
          </button>
          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-stone-200 hover:bg-stone-50 text-xs font-semibold text-stone-700 cursor-pointer"
            title="Account, Security & MCP"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{user.name.split(' ')[0]} · Security & MCP</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Log out"
            className="p-1.5 rounded-xl text-stone-500 hover:bg-stone-100 hover:text-stone-800 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Transparent Demo / Simulation Disclosure Panel */}
      {simInfoOpen && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-950 flex items-start justify-between gap-4 z-20">
          <div className="space-y-1 flex-1 min-w-0">
            <p className="font-semibold flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-amber-700" />
              Real security vs. simulated services
            </p>
            <p className="text-[11px] text-amber-900">
              <strong>Real:</strong> Salted <code>scrypt</code> passwords, HttpOnly SameSite cookies, SHA-256 tokens/OTPs, 5-attempt lockout, rate limiting, audit logs, session revocation, Streamable HTTP MCP, and code-level allergen/diet/confirmation/injection guardrails.
            </p>
            <p className="text-[11px] text-amber-900">
              <strong>Simulated:</strong>{' '}
              {simulation
                ? `Email (${simulation.email_delivery}), SMS OTP (${simulation.sms_otp_delivery}), Checkout (${simulation.payments}), Order tracker (${simulation.order_lifecycle}), Weather (${simulation.weather_and_eta}), Agent: ${simulation.agent_brain}.`
                : 'Demo inbox OTPs, checkout payments, order status timer, weather advisories.'}
            </p>
          </div>
          <button type="button" onClick={() => setSimInfoOpen(false)} className="shrink-0 text-[11px] font-semibold underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Email verification nudge for unverified real signups */}
      {!user.email_verified && user.email && (
        <div className="bg-orange-50 border-b border-orange-200 px-4 py-1.5 text-[11.5px] text-orange-950 flex items-center justify-between gap-2 z-10">
          <span>
            Email <strong>{user.email}</strong> is not verified yet. Verify to complete your account setup.
          </span>
          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="font-semibold text-[#d94316] hover:underline cursor-pointer shrink-0"
          >
            Verify now →
          </button>
        </div>
      )}

      {/* Main split layout: workspace + live cart sidebar */}
      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 min-w-0 h-full overflow-hidden">
          {tab === 'chat' && (
            <ChatPanel
              user={user}
              engineLabel={engineLabel}
              suggestions={suggestions}
              messages={messages}
              setMessages={setMessages}
              conversationId={conversationId}
              setConversationId={setConversationId}
              onCartRefresh={async () => {
                setCart(await api.getCart());
              }}
              onOrderPlaced={async (order) => {
                setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
                setCart(await api.getCart());
              }}
            />
          )}

          {tab === 'explore' && (
            <MenuExplorer
              user={user}
              onCartChange={async () => {
                setCart(await api.getCart());
              }}
            />
          )}

          {tab === 'orders' && (
            <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6">
              <div className="max-w-3xl mx-auto space-y-4">
                <div>
                  <h2 className="font-display font-bold text-xl text-stone-900">Your Orders</h2>
                  <p className="text-xs text-stone-500">
                    Live status updates push over SSE (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
                  </p>
                </div>
                {orders.length === 0 ? (
                  <div className="rounded-2xl bg-white border border-stone-200 p-10 text-center">
                    <p className="text-sm font-semibold text-stone-700">No orders yet</p>
                    <p className="text-xs text-stone-500 mt-1">Place your first order with Genie or from Explore.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {orders.map((o) => (
                      <OrderTrackerCard
                        key={o.id}
                        initialOrder={o}
                        onUpdate={(updated) => {
                          setOrders((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>

        {/* Desktop live cart sidebar */}
        <div className="hidden lg:block w-[320px] shrink-0 h-full">
          <CartPanel
            cart={cart}
            onCartChange={async () => {
              setCart(await api.getCart());
            }}
            onOrderPlaced={async (order) => {
              setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
              setTab('orders');
            }}
            onOpenGroupModal={() => setGroupOpen(true)}
          />
        </div>

        {/* Mobile cart drawer */}
        {mobileCartOpen && (
          <div className="lg:hidden fixed inset-0 z-30 flex justify-end bg-black/35 backdrop-blur-xs" onClick={() => setMobileCartOpen(false)}>
            <div className="w-[88vw] max-w-[340px] h-full bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <CartPanel
                cart={cart}
                onCartChange={async () => {
                  setCart(await api.getCart());
                }}
                onOrderPlaced={async (order) => {
                  setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
                  setMobileCartOpen(false);
                  setTab('orders');
                }}
                onOpenGroupModal={() => {
                  setMobileCartOpen(false);
                  setGroupOpen(true);
                }}
              />
            </div>
          </div>
        )}
      </div>

      <ProfileMcpDialog
        open={profileOpen}
        initialTab={profileInitialTab}
        user={user}
        onClose={() => setProfileOpen(false)}
        onSaved={async (updated) => {
          setUser(updated);
          await refreshAllData();
        }}
      />

      <GroupOrderDialog
        open={groupOpen}
        user={user}
        onClose={() => setGroupOpen(false)}
        onLoadedToCart={async () => {
          setCart(await api.getCart());
        }}
      />
    </div>
  );
}
