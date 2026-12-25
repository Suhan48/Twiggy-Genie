import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ClipboardList,
  LogOut,
  MapPin,
  ShoppingBag,
  Sparkles,
  Store,
  User,
  Users,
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

type ActiveTab = 'genie' | 'kitchens' | 'orders';

export default function App() {
  const groupCodeParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('group') : null;

  const [joinGroupCode, setJoinGroupCode] = useState<string | null>(groupCodeParam);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  // AI-first: Genie is the primary landing experience
  const [tab, setTab] = useState<ActiveTab>('genie');
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionsPayload | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string>('');
  const [pendingGeniePrompt, setPendingGeniePrompt] = useState<string | undefined>(undefined);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<'profile' | 'address' | 'security' | 'inbox' | 'apps'>('profile');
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
      <div className="min-h-screen flex items-center justify-center bg-[#f7f5f0]">
        <div className="flex items-center gap-2.5 text-sm font-display font-semibold text-[#17211c]">
          <Sparkles className="w-5 h-5 text-[#c4542d] animate-pulse" />
          Twiggy Genie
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
    <div className="h-screen flex flex-col bg-[#f7f5f0] overflow-hidden">
      {/* Original editorial header */}
      <header className="h-16 shrink-0 bg-white border-b border-[#e4ded2] px-4 md:px-6 flex items-center justify-between gap-2 md:gap-3 z-20">
        <div className="flex items-center gap-3 lg:gap-5 min-w-0 flex-1 overflow-hidden">
          <button
            type="button"
            onClick={() => setTab('genie')}
            className="flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-full bg-[#17211c] text-white flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-[#e98e6a]" />
            </div>
            <span className="font-display font-semibold text-lg tracking-tight text-[#17211c] hidden sm:inline">
              Twiggy Genie
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setProfileInitialTab('address'); setProfileOpen(true); }}
            title="Set address manually or track live GPS location on map"
            className="hidden md:flex items-center gap-1.5 text-left min-w-0 max-w-full overflow-hidden hover:opacity-75 cursor-pointer pl-3 lg:pl-4 border-l border-[#e4ded2]"
          >
            <MapPin className="w-3.5 h-3.5 text-[#c4542d] shrink-0" />
            <div className="min-w-0 leading-tight overflow-hidden">
              <div className="flex items-center gap-1">
                <span className="text-xs font-semibold text-[#17211c] truncate">{user.city}</span>
                <ChevronDown className="w-3 h-3 text-[#64695f] shrink-0" />
              </div>
              <p className="text-[11px] text-[#64695f] truncate hidden lg:block max-w-[160px] xl:max-w-[220px]">
                {user.address}
              </p>
            </div>
          </button>
        </div>

        <nav className="inline-flex items-center rounded-full bg-[#f7f5f0] border border-[#e4ded2] p-1 shrink-0" aria-label="Primary">
          <button
            type="button"
            onClick={() => setTab('genie')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              tab === 'genie' ? 'bg-[#17211c] text-white' : 'text-[#5c635e] hover:text-[#17211c]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Genie
          </button>
          <button
            type="button"
            onClick={() => setTab('kitchens')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              tab === 'kitchens' ? 'bg-[#17211c] text-white' : 'text-[#5c635e] hover:text-[#17211c]'
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            Kitchens
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('orders');
              api.listOrders().then((r) => setOrders(r.orders)).catch(() => {});
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              tab === 'orders' ? 'bg-[#17211c] text-white' : 'text-[#5c635e] hover:text-[#17211c]'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Orders
            {activeOrdersCount > 0 && (
              <span className="ml-0.5 w-4 h-4 rounded-full bg-[#c4542d] text-white text-[10px] font-bold flex items-center justify-center">
                {activeOrdersCount}
              </span>
            )}
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0 justify-end flex-1">
          <button
            type="button"
            onClick={() => setGroupOpen(true)}
            title="Start a shared group order link with friends"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#e4ded2] bg-[#faf8f4] hover:border-[#c4542d] hover:text-[#c4542d] text-xs font-semibold text-[#17211c] cursor-pointer"
          >
            <Users className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Group</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileCartOpen((v) => !v)}
            className="lg:hidden inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#2b6a4b] text-white text-xs font-semibold cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            {cartCount}
          </button>
          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#dfd9cc] hover:border-[#17211c] text-xs font-semibold text-[#17211c] cursor-pointer"
          >
            <User className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{user.name.split(' ')[0]}</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            className="p-2 rounded-full text-[#64695f] hover:bg-[#efeae0] hover:text-[#17211c] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {!user.email_verified && user.email && (
        <div className="bg-[#efeae0] border-b border-[#e4ded2] px-5 py-1.5 text-[11.5px] text-[#17211c] flex items-center justify-between gap-2 z-10">
          <span>
            Please verify <strong>{user.email}</strong> to secure your dining profile.
          </span>
          <button
            type="button"
            onClick={() => { setProfileInitialTab('profile'); setProfileOpen(true); }}
            className="font-semibold text-[#c4542d] hover:underline cursor-pointer shrink-0"
          >
            Verify →
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 min-w-0 h-full overflow-hidden">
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
                const [nextCart, nextSug] = await Promise.all([api.getCart(), api.getSuggestions()]);
                setCart(nextCart);
                setSuggestions(nextSug);
              }}
              onOpenKitchens={() => setTab('kitchens')}
            />
          )}

          {tab === 'kitchens' && (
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

          {tab === 'orders' && (
            <div className="h-full overflow-y-auto thin-scroll p-5 md:p-8">
              <div className="max-w-3xl mx-auto space-y-5">
                <h2 className="font-display font-semibold text-2xl text-[#17211c]">Your Orders</h2>
                {orders.length === 0 ? (
                  <div className="rounded-3xl bg-white border border-[#e4ded2] p-10 text-center space-y-3">
                    <img
                      src="/images/biryani.jpg"
                      alt="Steaming saffron biryani"
                      className="w-28 h-28 rounded-2xl object-cover mx-auto border border-[#e4ded2]"
                    />
                    <p className="font-display font-semibold text-lg text-[#17211c]">No orders yet</p>
                    <p className="text-xs text-[#64695f]">Ask Genie to pick something tasty for you.</p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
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

        {/* Desktop Order Bag sidebar */}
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

        {/* Mobile Order Bag drawer */}
        {mobileCartOpen && (
          <div className="lg:hidden fixed inset-0 z-30 flex justify-end bg-[#17211c]/40 backdrop-blur-xs" onClick={() => setMobileCartOpen(false)}>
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
