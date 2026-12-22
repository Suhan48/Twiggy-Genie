import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Sun,
  Volume2,
  XCircle,
} from 'lucide-react';
import { streamGenieChat } from '../api';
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
      return <strong key={idx} className="font-bold text-[#02060c]">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className="bg-stone-100 text-[#282c3f] px-1.5 py-0.5 rounded font-mono text-[11px]">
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
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[#282c3f]">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.trim().startsWith('- ')) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-[#fc8019] font-bold">•</span>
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
    <div className="mt-1.5 text-[11px] text-[#686b78]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 hover:text-[#282c3f] font-medium cursor-pointer"
      >
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        {open ? 'Hide activity' : `View activity (${calls.length} ${calls.length === 1 ? 'step' : 'steps'})`}
      </button>

      {open && (
        <div className="mt-1.5 rounded-xl border border-stone-200 bg-white divide-y divide-stone-100 overflow-hidden">
          {calls.map((c, idx) => (
            <div key={idx} className="px-3 py-2 flex items-start gap-2">
              {c.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#1ba672] shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-semibold text-[#282c3f]">
                  {STEP_LABELS[c.tool] || c.tool.replace(/_/g, ' ')}
                </p>
                <p className={`text-[11px] ${c.ok ? 'text-[#686b78]' : 'text-rose-600'}`}>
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
}: Props) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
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
      setVoiceNotice('Voice ordering works best in Chrome or Edge.');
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

  return (
    <div className="flex flex-col h-full bg-[#f4f5f7]">
      {/* Subtle meal/weather bar */}
      <div className="px-4 py-2.5 bg-white border-b border-stone-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#686b78]">
          {suggestions?.weather.vibe === 'rainy' ? (
            <CloudRain className="w-4 h-4 text-sky-600" />
          ) : (
            <Sun className="w-4 h-4 text-amber-500" />
          )}
          <span className="font-bold text-[#02060c]">{suggestions?.meal_slot || 'Food Concierge'}</span>
          {suggestions && (
            <span className="hidden sm:inline">
              · {user.city} {suggestions.weather.tempC}°C ({suggestions.weather.condition})
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#1ba672] font-bold text-[11px] capitalize">
            {user.diet === 'veg' ? 'Pure Veg' : user.diet}
          </span>
          {user.allergens.map((a) => (
            <span key={a} className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold text-[11px]">
              no {a.replace('_', ' ')}
            </span>
          ))}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => { setMessages([]); setConversationId(''); }}
              className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[#686b78] hover:bg-stone-100 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> New
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto thin-scroll px-4 py-6 space-y-4" aria-live="polite">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto pt-6 space-y-6">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#fc8019] text-white flex items-center justify-center shadow-md shadow-orange-500/25">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="font-display text-2xl font-extrabold text-[#02060c]">
                Hi {user.name.split(' ')[0]}, what should we order?
              </h2>
              <p className="text-sm text-[#686b78] max-w-md mx-auto">
                {suggestions?.weather.advisory ||
                  'Tell Genie what you feel like eating in English or Hinglish. Review your cart and confirm when ready.'}
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {quickChips.map((chip, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => sendMessage(chip)}
                  className="text-left p-4 rounded-2xl bg-white border border-stone-200/90 hover:border-[#fc8019] hover:shadow-sm transition cursor-pointer"
                >
                  <p className="text-xs font-bold text-[#02060c]">{chip}</p>
                  <p className="text-[11px] text-[#fc8019] font-semibold mt-1">Order with Genie →</p>
                </button>
              ))}
            </div>

            {suggestions && suggestions.usual.length > 0 && (
              <div className="rounded-2xl bg-white border border-orange-200/80 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                <div>
                  <p className="text-[11px] uppercase tracking-wider font-extrabold text-[#fc8019]">
                    Your usual
                  </p>
                  <p className="text-sm font-bold text-[#02060c] mt-0.5">
                    {suggestions.usual[0].dish_name} · {suggestions.usual[0].restaurant_name}
                  </p>
                  <p className="text-xs text-[#686b78]">Ordered {suggestions.usual[0].order_count}× before · ₹{suggestions.usual[0].last_price}</p>
                </div>
                <button
                  type="button"
                  onClick={() => sendMessage('Order my usual')}
                  className="px-4 py-2 rounded-xl bg-[#fc8019] hover:bg-[#e56f0f] text-white text-xs font-bold cursor-pointer"
                >
                  Reorder
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[82%] bg-[#02060c] text-white px-4 py-2.5 rounded-2xl rounded-br-md text-[13.5px] leading-relaxed shadow-sm">
                    {msg.content}
                  </div>
                ) : (
                  <div className="max-w-[90%] w-full space-y-2">
                    <div className="flex items-start gap-2.5">
                      <div className="w-7 h-7 rounded-xl bg-[#fc8019] text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="bg-white border border-stone-200/80 rounded-2xl rounded-tl-md px-4 py-3 shadow-xs">
                          {msg.content ? (
                            <SafeMessageBody text={msg.content} />
                          ) : (
                            <div className="flex items-center gap-2 text-xs text-[#686b78]">
                              <span className="w-2 h-2 rounded-full bg-[#fc8019] animate-pulse-dot" />
                              Finding the best dishes for you…
                            </div>
                          )}

                          {msg.preview && (
                            <div className="mt-3 rounded-xl border border-orange-200 bg-[#fff4ea] p-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs">
                                <p className="font-bold text-[#02060c]">
                                  {msg.preview.restaurant.name} · ₹{msg.preview.total} (~{msg.preview.eta_minutes} mins)
                                </p>
                                <p className="text-[11px] text-[#686b78]">
                                  Delivering to {msg.preview.delivery_address}
                                </p>
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => sendMessage('no, cancel that')}
                                  className="px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-[#686b78] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => sendMessage('yes')}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#1ba672] hover:bg-[#158e61] text-white text-xs font-bold cursor-pointer"
                                >
                                  {msg.preview.requires_high_value_ack ? 'Confirm order' : 'Place order'}
                                </button>
                              </div>
                            </div>
                          )}

                          {!msg.streaming && msg.content && (
                            <div className="mt-2 pt-1.5 border-t border-stone-100 flex justify-end">
                              <button
                                type="button"
                                onClick={() => speakText(msg.content)}
                                className="inline-flex items-center gap-1 text-[11px] text-[#686b78] hover:text-[#02060c] cursor-pointer"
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
                          <div className="mt-2">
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

      <div className="p-3.5 bg-white border-t border-stone-200/80">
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
            className={`p-2.5 rounded-xl border transition shrink-0 cursor-pointer ${
              listening
                ? 'bg-rose-500 border-rose-500 text-white animate-pulse'
                : 'bg-[#f4f5f7] border-stone-200 text-[#686b78] hover:bg-stone-200'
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
                : 'Ask for spicy dosa under ₹300, "make it two", or order in Hinglish…'
            }
            className="flex-1 rounded-xl border border-stone-200 bg-[#f4f5f7] focus:bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#fc8019]/25 focus:border-[#fc8019]"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message"
            className="inline-flex items-center gap-1.5 bg-[#fc8019] hover:bg-[#e56f0f] disabled:opacity-50 text-white font-bold text-sm px-4 py-2.5 rounded-xl transition cursor-pointer shrink-0 shadow-sm"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
