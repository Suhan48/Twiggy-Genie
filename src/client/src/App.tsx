import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ClipboardList,
  Home,
  LogOut,
  MapPin,
  ShoppingBag,
  Sparkles,
  User,
  UtensilsCrossed,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import type { Cart, ChatMessage, Order, SuggestionsPayload, UserProfile } from './types';
import { AuthModal } from './components/AuthModal';
import { ChatPanel } from './components/ChatPanel';
import { CartPanel } from './components/CartPanel';
import { MenuExplorer } from './components/MenuExplorer';
import { OrderTrackerCard } from './components/OrderTrackerCard';
import { ProfileMcpDialog } from './components/ProfileMcpDialog';
import { GroupJoinPage, GroupOrderDialog } from './components/GroupOrderView';

type ActiveTab = 'home' | 'genie' | 'orders';

export default function App() {
  const groupCodeParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('group') : null;

  const [joinGroupCode, setJoinGroupCode] = useState<string | null>(groupCodeParam);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<ActiveTab>('home');
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionsPayload | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string>('');
  const [pendingGeniePrompt, setPendingGeniePrompt] = useState<string | undefined>(undefined);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<'profile' | 'security' | 'inbox' | 'apps'>('profile');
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
      <div className="min-h-screen flex items-center justify-center bg-[#f4f5f7]">
        <div className="flex items-center gap-3 text-sm font-bold text-[#282c3f]">
          <div className="w-9 h-9 rounded-2xl bg-[#fc8019] text-white flex items-center justify-center animate-pulse">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          Twiggy
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthModal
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
  const cartCount = cart?.item_count || 0;

  return (
    <div className="h-screen flex flex-col bg-[#f4f5f7] overflow-hidden">
      {/* Swiggy-inspired crisp white top header */}
      <header className="h-16 shrink-0 bg-white border-b border-stone-200/80 px-4 md:px-6 flex items-center justify-between gap-3 z-20 shadow-[0_1px_12px_rgba(2,6,12,0.04)]">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => setTab('home')}
            className="flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-[#fc8019] text-white flex items-center justify-center shadow-sm">
              <UtensilsCrossed className="w-5 h-5" />
            </div>
            <span className="font-display font-extrabold text-lg tracking-tight text-[#02060c] hidden sm:inline">
              Twiggy
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="flex items-center gap-1.5 text-left min-w-0 hover:opacity-80 cursor-pointer"
          >
            <MapPin className="w-4 h-4 text-[#fc8019] shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-0.5">
                <span className="text-xs font-extrabold text-[#02060c] border-b-2 border-[#02060c] pb-px">
                  {user.city}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#fc8019]" />
              </div>
              <p className="text-[11px] text-[#686b78] truncate max-w-[160px] md:max-w-[240px]">
                {user.address}
              </p>
            </div>
          </button>
        </div>

        <nav className="flex items-center gap-1 sm:gap-5" aria-label="Primary">
          <button
            type="button"
            onClick={() => setTab('home')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
              tab === 'home' ? 'text-[#fc8019]' : 'text-[#282c3f] hover:text-[#fc8019]'
            }`}
          >
            <Home className="w-4 h-4" />
            <span className="hidden md:inline">Home</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('genie')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
              tab === 'genie' ? 'text-[#fc8019] bg-[#fff4ea]' : 'text-[#282c3f] hover:text-[#fc8019]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Genie</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('orders');
              api.listOrders().then((r) => setOrders(r.orders)).catch(() => {});
            }}
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
              tab === 'orders' ? 'text-[#fc8019]' : 'text-[#282c3f] hover:text-[#fc8019]'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span className="hidden md:inline">Orders</span>
            {activeOrdersCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-[#fc8019] text-white text-[10px] font-bold flex items-center justify-center">
                {activeOrdersCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs sm:text-sm font-bold text-[#282c3f] hover:text-[#fc8019] cursor-pointer"
          >
            <User className="w-4 h-4" />
            <span className="hidden lg:inline">{user.name.split(' ')[0]}</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileCartOpen((v) => !v)}
            className="lg:hidden relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1ba672] text-white text-xs font-bold cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            {cartCount}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            className="p-1.5 rounded-xl text-[#686b78] hover:bg-stone-100 hover:text-[#02060c] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </nav>
      </header>

      {/* Email verification nudge for unverified accounts */}
      {!user.email_verified && user.email && (
        <div className="bg-[#fff4ea] border-b border-orange-200 px-4 py-1.5 text-[11.5px] text-[#282c3f] flex items-center justify-between gap-2 z-10">
          <span>
            Please verify <strong>{user.email}</strong> to secure your account.
          </span>
          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="font-bold text-[#fc8019] hover:underline cursor-pointer shrink-0"
          >
            Verify →
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 min-w-0 h-full overflow-hidden">
          {tab === 'home' && (
            <MenuExplorer
              user={user}
              suggestions={suggestions}
              onCartChange={async () => {
                setCart(await api.getCart());
              }}
              onOpenGenie={(prompt) => {
                if (prompt) setPendingGeniePrompt(prompt);
                setTab('genie');
              }}
            />
          )}

          {tab === 'genie' && (
            <ChatPanel
              user={user}
              suggestions={suggestions}
              messages={messages}
              setMessages={setMessages}
              conversationId={conversationId}
              setConversationId={setConversationId}
              initialPrompt={pendingGeniePrompt}
              onClearInitialPrompt={() => setPendingGeniePrompt(undefined)}
              onCartRefresh={async () => {
                setCart(await api.getCart());
              }}
              onOrderPlaced={async (order) => {
                setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
                setCart(await api.getCart());
              }}
            />
          )}

          {tab === 'orders' && (
            <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6">
              <div className="max-w-3xl mx-auto space-y-4">
                <h2 className="font-display font-extrabold text-2xl text-[#02060c]">Past Orders</h2>
                {orders.length === 0 ? (
                  <div className="rounded-2xl bg-white border border-stone-200 p-10 text-center">
                    <p className="text-sm font-bold text-[#02060c]">No orders yet</p>
                    <p className="text-xs text-[#686b78] mt-1">Order from your favourite restaurants or ask Genie.</p>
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

        {/* Desktop Cart Sidebar */}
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

        {/* Mobile Cart Drawer */}
        {mobileCartOpen && (
          <div className="lg:hidden fixed inset-0 z-30 flex justify-end bg-black/40 backdrop-blur-xs" onClick={() => setMobileCartOpen(false)}>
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
