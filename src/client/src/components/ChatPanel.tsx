import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Sun,
  Volume2,
  XCircle,
} from 'lucide-react';
import { api, streamGenieChat } from '../api';
import { formatEtaRange, getDishPhoto } from '../foodPhotos';
import type {
  ChatMessage,
  Order,
  OrderPreview,
  SuggestionsPayload,
  ToolTraceEntry,
  UserProfile,
} from '../types';
import { OrderTrackerCard } from './OrderTrackerCard';

interface Props {
  user: UserProfile;
  suggestions: SuggestionsPayload | null;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  conversationId?: string;
  setConversationId: (id: string) => void;
  initialPrompt?: string;
  onClearInitialPrompt?: () => void;
  onCartRefresh: () => Promise<void>;
  onOrderPlaced: (order: Order) => void;
  onOpenKitchens: () => void;
}

const STEP_LABELS: Record<string, string> = {
  search_restaurants: 'Searched nearby kitchens',
  get_menu: 'Checked restaurant menu',
  add_to_cart: 'Added dish to cart',
  update_cart_item: 'Updated cart quantity',
  remove_from_cart: 'Removed dish from cart',
  clear_cart: 'Cleared cart',
  view_cart: 'Checked cart total',
  preview_order: 'Prepared order summary',
  place_order: 'Placed order',
  track_order: 'Checked delivery status',
  cancel_order: 'Cancelled order',
  get_suggestions: 'Checked your favourites',
  get_order_history: 'Looked up past orders',
  get_profile: 'Checked food preferences',
};

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx} className="font-semibold text-[#17211c]">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className="bg-[#f0ebe2] text-[#17211c] px-1.5 py-0.5 rounded font-mono text-[11px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={idx} className="italic">{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function SafeMessageBody({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-[14px] leading-relaxed text-[#26312c]">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.trim().startsWith('- ')) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-[#c4542d] font-bold">·</span>
              <span>{renderInlineMarkdown(line.trim().slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

function ActivityAccordion({ calls }: { calls: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  if (calls.length === 0) return null;

  return (
    <div className="mt-1.5 text-[11px] text-[#6a7068]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 hover:text-[#17211c] font-medium cursor-pointer"
      >
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        {open ? 'Hide steps' : `See steps (${calls.length})`}
      </button>

      {open && (
        <div className="mt-1.5 rounded-2xl border border-[#e4ded2] bg-white divide-y divide-[#efebe3] overflow-hidden">
          {calls.map((c, idx) => (
            <div key={idx} className="px-3.5 py-2.5 flex items-start gap-2.5">
              {c.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2b6a4b] shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-semibold text-[#17211c]">
                  {STEP_LABELS[c.tool] || c.tool.replace(/_/g, ' ')}
                </p>
                <p className={`text-[11px] ${c.ok ? 'text-[#6a7068]' : 'text-rose-600'}`}>
                  {c.ok ? c.summary : c.error || c.summary}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  user,
  suggestions,
  messages,
  setMessages,
  conversationId,
  setConversationId,
  initialPrompt,
  onClearInitialPrompt,
  onCartRefresh,
  onOrderPlaced,
  onOpenKitchens,
}: Props) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [addingId, setAddingId] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    if (initialPrompt && !busy) {
      onClearInitialPrompt?.();
      sendMessage(initialPrompt);
    }
  }, [initialPrompt]);

  async function quickAddDish(dishId: string) {
    setAddingId(dishId);
    try {
      await api.addToCart(dishId, 1, true);
      await onCartRefresh();
    } finally {
      setAddingId('');
    }
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setInput('');
    setBusy(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const botId = `a_${Date.now()}`;
    const placeholder: ChatMessage = {
      id: botId,
      role: 'assistant',
      content: '',
      tool_calls: [],
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, placeholder]);

    try {
      await streamGenieChat({ message: trimmed, conversation_id: conversationId }, (type, data) => {
        if (type === 'meta') {
          if (typeof data.conversation_id === 'string') setConversationId(data.conversation_id);
        } else if (type === 'tool_result') {
          const entry = data as unknown as ToolTraceEntry;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botId ? { ...m, tool_calls: [...(m.tool_calls || []), entry] } : m
            )
          );
        } else if (type === 'delta') {
          const chunk = String(data.text || '');
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, content: m.content + chunk } : m))
          );
        } else if (type === 'preview') {
          const preview = data as unknown as OrderPreview;
          setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, preview } : m)));
        } else if (type === 'order_placed') {
          const order = data as unknown as Order;
          setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, order_placed: order } : m)));
          onOrderPlaced(order);
        } else if (type === 'cart_updated') {
          onCartRefresh();
        } else if (type === 'done') {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, streaming: false } : m))
          );
        } else if (type === 'error') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botId
                ? { ...m, streaming: false, content: String(data.message || 'Sorry, something went wrong.') }
                : m
            )
          );
        }
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botId
            ? { ...m, streaming: false, content: err instanceof Error ? err.message : 'Request failed' }
            : m
        )
      );
    } finally {
      setBusy(false);
    }
  }

  function toggleVoiceInput() {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceNotice('Voice ordering is supported in Chrome and Edge.');
      setTimeout(() => setVoiceNotice(''), 3500);
      return;
    }

    const rec = new Rec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript || '';
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  function speakText(text: string) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/\*\*|`|\*/g, '');
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }

  const quickChips = suggestions?.recommended_prompts?.slice(0, 4) || [
    'Something spicy under ₹300 arriving fast',
    'Kuch tasty veg dikhao under ₹350',
    'A light healthy lunch',
    'A dessert under ₹200',
  ];

  const featuredDishes = suggestions?.recommended_dishes?.slice(0, 4) || [];

  return (
    <div className="flex flex-col h-full bg-[#f7f5f0]">
      {/* Quiet editorial context ribbon */}
      <div className="px-5 py-2.5 bg-white/80 backdrop-blur border-b border-[#e4ded2] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#5c635e]">
          {suggestions?.weather.vibe === 'rainy' ? (
            <CloudRain className="w-3.5 h-3.5 text-sky-700" />
          ) : (
            <Sun className="w-3.5 h-3.5 text-amber-600" />
          )}
          <span className="font-semibold text-[#17211c]">{suggestions?.meal_slot || 'Ready to order'}</span>
          {suggestions && (
            <span className="hidden sm:inline">
              · {user.city} · {suggestions.weather.tempC}°C, {suggestions.weather.condition}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="px-2.5 py-0.5 rounded-full bg-[#e6efe9] text-[#2b6a4b] font-semibold text-[11px] capitalize">
            {user.diet === 'veg' ? 'Vegetarian' : user.diet}
          </span>
          {user.allergens.map((a) => (
            <span key={a} className="px-2.5 py-0.5 rounded-full bg-[#f7e7e4] text-[#9b3a2b] font-medium text-[11px]">
              no {a.replace('_', ' ')}
            </span>
          ))}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => { setMessages([]); setConversationId(''); }}
              className="ml-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[#5c635e] hover:bg-[#efeae0] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> New chat
            </button>
          )}
        </div>
      </div>

      {/* Main conversation / AI-first home canvas */}
      <div className="flex-1 overflow-y-auto thin-scroll px-5 md:px-8 py-6" aria-live="polite">
        {messages.length === 0 ? (
          <div className="max-w-4xl mx-auto space-y-8 pb-4">
            {/* Editorial AI Hero */}
            <div className="grid md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-3">
                <p className="text-[11px] uppercase tracking-[0.2em] font-semibold text-[#c4542d]">
                  Twiggy Genie · Personal Ordering
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#17211c] leading-[1.12]">
                  Good {suggestions?.meal_slot === 'Breakfast' ? 'morning' : suggestions?.meal_slot === 'Lunch' ? 'afternoon' : 'evening'}, {user.name.split(' ')[0]}. What sounds good tonight?
                </h1>
                <p className="text-sm text-[#5c635e] leading-relaxed max-w-lg">
                  {suggestions?.weather.advisory ||
                    'Ask in English or Hinglish for anything by mood, budget, spice level, or arrival time. Genie builds your cart safely and waits for your confirmation.'}
                </p>
              </div>

              <div className="md:col-span-5">
                <div className="relative h-44 md:h-48 rounded-3xl overflow-hidden border border-[#e4ded2] shadow-sm">
                  <img
                    src="/images/dining-hero.jpg"
                    alt="Warm freshly prepared Indian meal spread"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#17211c]/65 via-transparent to-transparent" />
                  <p className="absolute bottom-3 left-4 right-4 text-xs text-white/95 font-medium">
                    120 kitchens across 6 cities, filtered to your profile
                  </p>
                </div>
              </div>
            </div>

            {/* Inline natural-language order bar right on the hero */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="rounded-2xl bg-white border border-[#ddd5c7] shadow-[0_8px_28px_rgba(23,33,28,0.06)] p-2 flex items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleVoiceInput}
                aria-label={listening ? 'Stop voice input' : 'Start voice input'}
                className={`p-3 rounded-xl transition shrink-0 cursor-pointer ${
                  listening
                    ? 'bg-rose-600 text-white animate-pulse'
                    : 'bg-[#f7f5f0] text-[#5c635e] hover:bg-[#efeae0]'
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Try "something spicy under ₹300 arriving in 30 minutes"'
                className="flex-1 bg-transparent px-2 py-2 text-sm text-[#17211c] placeholder:text-[#8c918b] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="inline-flex items-center gap-1.5 bg-[#17211c] hover:bg-[#23322a] disabled:opacity-45 text-white text-xs font-semibold px-5 py-3 rounded-xl transition cursor-pointer shrink-0"
              >
                Ask Genie <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>

            {/* Quick request prompts */}
            <div className="flex flex-wrap gap-2">
              {quickChips.map((chip, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => sendMessage(chip)}
                  className="px-3.5 py-2 rounded-full bg-white border border-[#e4ded2] hover:border-[#c4542d] hover:text-[#c4542d] text-xs font-medium text-[#26312c] transition cursor-pointer"
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Repeat your usual card with real photo */}
            {suggestions && suggestions.usual.length > 0 && (
              <div className="rounded-3xl bg-white border border-[#e4ded2] p-4 flex flex-wrap items-center justify-between gap-4 shadow-xs">
                <div className="flex items-center gap-4 min-w-0">
                  <img
                    src={getDishPhoto(suggestions.usual[0].dish_name)}
                    alt={suggestions.usual[0].dish_name}
                    className="w-16 h-16 rounded-2xl object-cover shrink-0 border border-[#e4ded2]"
                  />
                  <div className="min-w-0">
                    <p className="text-[10.5px] uppercase tracking-[0.16em] font-semibold text-[#c4542d]">
                      Order your usual
                    </p>
                    <p className="font-display font-semibold text-base text-[#17211c] truncate">
                      {suggestions.usual[0].dish_name}
                    </p>
                    <p className="text-xs text-[#64695f]">
                      {suggestions.usual[0].restaurant_name} · ₹{suggestions.usual[0].last_price} · Ordered {suggestions.usual[0].order_count}× before
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => sendMessage('Order my usual')}
                  className="px-5 py-2.5 rounded-full bg-[#c4542d] hover:bg-[#a64321] text-white text-xs font-semibold cursor-pointer shrink-0"
                >
                  Reorder now
                </button>
              </div>
            )}

            {/* Real photography curated dish picks */}
            {featuredDishes.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-[#17211c]">
                      Curated for you in {user.city}
                    </h2>
                    <p className="text-xs text-[#64695f]">Safe for your profile and ready fast</p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenKitchens}
                    className="text-xs font-semibold text-[#c4542d] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Browse all kitchens <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {featuredDishes.map((dish) => (
                    <article
                      key={dish.dish_id}
                      className="group rounded-2xl bg-white border border-[#e4ded2] overflow-hidden shadow-xs hover:shadow-md transition flex flex-col"
                    >
                      <div className="relative h-36 overflow-hidden bg-[#efeae0]">
                        <img
                          src={getDishPhoto(dish.name, dish.cuisine)}
                          alt={dish.name}
                          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-[#17211c]/80 backdrop-blur-xs text-white text-[10.5px] font-medium">
                          {formatEtaRange(dish.eta_minutes)}
                        </span>
                      </div>
                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                        <div>
                          <h3 className="font-semibold text-sm text-[#17211c] leading-snug line-clamp-1">
                            {dish.name}
                          </h3>
                          <p className="text-[11px] text-[#64695f] line-clamp-1 mt-0.5">
                            {dish.restaurant_name} · {dish.cuisine}
                          </p>
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          <span className="font-bold text-sm text-[#17211c]">₹{dish.price}</span>
                          <button
                            type="button"
                            disabled={addingId === dish.dish_id}
                            onClick={() => quickAddDish(dish.dish_id)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-full border border-[#17211c] text-[#17211c] hover:bg-[#17211c] hover:text-white text-[11px] font-semibold transition cursor-pointer"
                          >
                            <Plus className="w-3 h-3" /> {addingId === dish.dish_id ? 'Adding' : 'Add'}
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[82%] bg-[#17211c] text-white px-4 py-2.5 rounded-2xl rounded-br-sm text-[14px] leading-relaxed">
                    {msg.content}
                  </div>
                ) : (
                  <div className="max-w-[92%] w-full space-y-2">
                    <div className="flex items-start gap-2.5">
                      <div className="w-7 h-7 rounded-full bg-[#c4542d] text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="bg-white border border-[#e4ded2] rounded-2xl rounded-tl-sm px-4 py-3.5 shadow-xs">
                          {msg.content ? (
                            <SafeMessageBody text={msg.content} />
                          ) : (
                            <div className="flex items-center gap-2 text-xs text-[#64695f]">
                              <span className="w-2 h-2 rounded-full bg-[#c4542d] animate-pulse-dot" />
                              Curating safe options for you…
                            </div>
                          )}

                          {/* Rich photographic order preview inside chat */}
                          {msg.preview && (
                            <div className="mt-3.5 rounded-2xl border border-[#e4ded2] bg-[#faf8f4] p-3.5 space-y-3">
                              <div className="flex items-center gap-3">
                                <img
                                  src={getDishPhoto(
                                    msg.preview.items[0]?.name || '',
                                    msg.preview.restaurant.cuisine
                                  )}
                                  alt={msg.preview.items[0]?.name || msg.preview.restaurant.name}
                                  className="w-16 h-16 rounded-xl object-cover shrink-0 border border-[#e4ded2]"
                                />
                                <div className="flex-1 min-w-0 text-xs">
                                  <p className="font-display font-semibold text-sm text-[#17211c] truncate">
                                    {msg.preview.restaurant.name}
                                  </p>
                                  <p className="text-[#5c635e] truncate">
                                    {msg.preview.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                                  </p>
                                  <p className="text-[11px] text-[#6a7068] mt-0.5">
                                    ₹{msg.preview.total} total · {formatEtaRange(msg.preview.eta_minutes)} · {msg.preview.delivery_address}
                                  </p>
                                </div>
                              </div>
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => sendMessage('no, cancel that')}
                                  className="px-4 py-1.5 rounded-full border border-[#d6cfc0] bg-white text-xs font-semibold text-[#5c635e] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => sendMessage('yes')}
                                  className="px-4 py-1.5 rounded-full bg-[#2b6a4b] hover:bg-[#22563c] text-white text-xs font-semibold cursor-pointer"
                                >
                                  {msg.preview.requires_high_value_ack ? 'Confirm order' : 'Place order'}
                                </button>
                              </div>
                            </div>
                          )}

                          {!msg.streaming && msg.content && (
                            <div className="mt-2.5 pt-2 border-t border-[#f0ebe2] flex justify-end">
                              <button
                                type="button"
                                onClick={() => speakText(msg.content)}
                                className="inline-flex items-center gap-1 text-[11px] text-[#6a7068] hover:text-[#17211c] cursor-pointer"
                              >
                                <Volume2 className="w-3 h-3" /> Read aloud
                              </button>
                            </div>
                          )}
                        </div>

                        {msg.tool_calls && msg.tool_calls.length > 0 && (
                          <ActivityAccordion calls={msg.tool_calls} />
                        )}

                        {msg.order_placed && (
                          <div className="mt-2.5">
                            <OrderTrackerCard initialOrder={msg.order_placed} compact />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Persistent bottom composer during active conversations */}
      {messages.length > 0 && (
        <div className="p-3.5 bg-white border-t border-[#e4ded2]">
          {voiceNotice && (
            <p className="text-[11px] text-amber-700 mb-2 text-center">{voiceNotice}</p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="max-w-3xl mx-auto flex items-center gap-2"
          >
            <button
              type="button"
              onClick={toggleVoiceInput}
              aria-label={listening ? 'Stop voice input' : 'Start voice input'}
              className={`p-2.5 rounded-full border transition shrink-0 cursor-pointer ${
                listening
                  ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                  : 'bg-[#f7f5f0] border-[#e4ded2] text-[#5c635e] hover:bg-[#efeae0]'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                listening
                  ? 'Listening…'
                  : 'Ask to swap a dish, make it two, or order something new…'
              }
              className="flex-1 rounded-full border border-[#dfd9cc] bg-[#faf9f6] focus:bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#c4542d]/25 focus:border-[#c4542d]"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send message"
              className="inline-flex items-center gap-1.5 bg-[#17211c] hover:bg-[#23322a] disabled:opacity-45 text-white font-semibold text-xs px-5 py-2.5 rounded-full transition cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" /> Send
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
