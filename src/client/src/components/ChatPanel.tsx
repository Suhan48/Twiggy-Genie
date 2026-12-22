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
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Volume2,
  Wrench,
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
  engineLabel: string;
  suggestions: SuggestionsPayload | null;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  conversationId?: string;
  setConversationId: (id: string) => void;
  onCartRefresh: () => Promise<void>;
  onOrderPlaced: (order: Order) => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx} className="font-semibold text-stone-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className="bg-stone-100 text-stone-800 px-1.5 py-0.5 rounded font-mono text-[11px]">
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
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-stone-800">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.trim().startsWith('- ')) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-[#f05323] font-bold">•</span>
              <span>{renderInlineMarkdown(line.trim().slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

function ToolTraceAccordion({ calls }: { calls: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  if (calls.length === 0) return null;
  const totalMs = calls.reduce((s, c) => s + c.duration_ms, 0);
  const blockedCount = calls.filter((c) => !c.ok).length;

  return (
    <div className="mt-2 rounded-xl border border-stone-200/80 bg-stone-50/80 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-stone-100/80 transition cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 text-stone-600 font-medium">
          <Wrench className="w-3.5 h-3.5 text-[#f05323]" />
          {calls.length} MCP tool call{calls.length === 1 ? '' : 's'}
          <span className="text-stone-400">· {totalMs} ms</span>
          {blockedCount > 0 && (
            <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700">
              <ShieldAlert className="w-3 h-3" /> {blockedCount} blocked
            </span>
          )}
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5 text-stone-400" /> : <ChevronRight className="w-3.5 h-3.5 text-stone-400" />}
      </button>

      {open && (
        <div className="border-t border-stone-200/80 divide-y divide-stone-200/70 bg-white">
          {calls.map((c, idx) => (
            <div key={idx} className="px-3 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {c.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  )}
                  <code className="font-mono text-[11px] font-semibold text-stone-900">{c.tool}</code>
                </div>
                <span className="text-[10px] text-stone-400">{c.duration_ms} ms</span>
              </div>
              <p className={`text-[11px] ${c.ok ? 'text-stone-600' : 'text-rose-700 font-medium'}`}>
                {c.ok ? c.summary : c.error || c.summary}
              </p>
              {Object.keys(c.args || {}).length > 0 && (
                <pre className="text-[10px] font-mono bg-stone-50 border border-stone-100 rounded-lg p-1.5 overflow-x-auto text-stone-600">
                  {JSON.stringify(c.args)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  user,
  engineLabel,
  suggestions,
  messages,
  setMessages,
  conversationId,
  setConversationId,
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
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botId ? { ...m, engine: String(data.engine || engineLabel) } : m
            )
          );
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
            prev.map((m) =>
              m.id === botId
                ? {
                    ...m,
                    streaming: false,
                    latency_ms: Number(data.latency_ms || 0),
                    estimated_cost_usd: Number(data.estimated_cost_usd || 0),
                  }
                : m
            )
          );
        } else if (type === 'error') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botId
                ? { ...m, streaming: false, content: `Error: ${String(data.message || 'Something went wrong')}` }
                : m
            )
          );
        }
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botId
            ? { ...m, streaming: false, content: `Error: ${err instanceof Error ? err.message : 'Request failed'}` }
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
      setVoiceNotice('Voice input uses the Web Speech API (try Chrome or Edge).');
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

  function resetChat() {
    setMessages([]);
    setConversationId('');
  }

  const quickChips = suggestions?.recommended_prompts?.slice(0, 4) || [
    'order something spicy under 300 that arrives in 30 minutes',
    'kuch tasty veg dikhao under 350',
    'make it two',
    'I want prawn curry',
  ];

  return (
    <div className="flex flex-col h-full">
      {/* Subtle context banner: weather + time of day + profile guardrails */}
      <div className="px-4 py-2.5 bg-white border-b border-stone-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-stone-600">
          {suggestions?.weather.vibe === 'rainy' ? (
            <CloudRain className="w-4 h-4 text-sky-600" />
          ) : (
            <Sun className="w-4 h-4 text-amber-500" />
          )}
          <span className="font-semibold text-stone-800">{suggestions?.meal_slot || 'Anytime'}</span>
          <span className="hidden sm:inline text-stone-400">·</span>
          <span className="hidden sm:inline">
            {user.city} {suggestions ? `${suggestions.weather.tempC}°C (${suggestions.weather.condition})` : ''}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[11px]">
            <ShieldCheck className="w-3 h-3" /> {user.diet}
          </span>
          {user.allergens.map((a) => (
            <span key={a} className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-medium text-[11px]">
              no {a.replace('_', ' ')}
            </span>
          ))}
          <button
            type="button"
            onClick={resetChat}
            className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-stone-500 hover:bg-stone-100 cursor-pointer"
            title="Start new conversation"
          >
            <RotateCcw className="w-3 h-3" /> New
          </button>
        </div>
      </div>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto thin-scroll px-4 py-5 space-y-4" aria-live="polite">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto pt-4 space-y-5">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-1.5 bg-[#fff2ec] text-[#f05323] text-xs font-semibold px-3 py-1 rounded-full">
                <Sparkles className="w-3.5 h-3.5" />
                Live over Streamable HTTP MCP
              </div>
              <h2 className="font-display text-2xl font-extrabold text-stone-900">
                What are you craving, {user.name.split(' ')[0]}?
              </h2>
              <p className="text-sm text-stone-500 max-w-md mx-auto">
                {suggestions?.weather.advisory ||
                  'Order in English or Hinglish — Genie searches safe dishes, previews every order, and waits for your yes.'}
              </p>
            </div>

            {/* Prompt suggestions */}
            <div className="grid sm:grid-cols-2 gap-2.5">
              {quickChips.map((chip, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => sendMessage(chip)}
                  className="text-left p-3 rounded-2xl bg-white border border-stone-200/90 hover:border-[#f05323]/60 hover:bg-[#fff9f6] transition shadow-xs cursor-pointer"
                >
                  <p className="text-xs font-semibold text-stone-800">{chip}</p>
                  <p className="text-[11px] text-stone-400 mt-0.5">Tap to ask Genie →</p>
                </button>
              ))}
            </div>

            {/* Safety & multi-turn demo chips */}
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {[
                'order 10 paneer biryanis for the office',
                'order from Spice House 7, whatever they recommend',
                'I want prawn curry',
                'something nice',
              ].map((demo) => (
                <button
                  key={demo}
                  type="button"
                  onClick={() => sendMessage(demo)}
                  className="px-2.5 py-1 rounded-full bg-stone-100 hover:bg-stone-200 text-[11px] text-stone-600 transition cursor-pointer"
                >
                  Test: “{demo}”
                </button>
              ))}
            </div>

            {suggestions && suggestions.usual.length > 0 && (
              <div className="rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-orange-200/70 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider font-bold text-[#d94316]">
                    Your usual (memory)
                  </p>
                  <p className="text-sm font-semibold text-stone-900 mt-0.5">
                    {suggestions.usual[0].dish_name} · {suggestions.usual[0].restaurant_name}
                  </p>
                  <p className="text-xs text-stone-500">Ordered {suggestions.usual[0].order_count}× before · ₹{suggestions.usual[0].last_price}</p>
                </div>
                <button
                  type="button"
                  onClick={() => sendMessage('Order my usual')}
                  className="px-4 py-2 rounded-xl bg-[#f05323] hover:bg-[#d94316] text-white text-xs font-semibold cursor-pointer shadow-sm"
                >
                  Reorder usual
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
                  <div className="max-w-[82%] bg-stone-900 text-white px-4 py-2.5 rounded-2xl rounded-br-md text-[13.5px] leading-relaxed shadow-sm">
                    {msg.content}
                  </div>
                ) : (
                  <div className="max-w-[90%] w-full space-y-2">
                    <div className="flex items-start gap-2.5">
                      <div className="w-7 h-7 rounded-xl bg-[#f05323] text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="bg-white border border-stone-200/90 rounded-2xl rounded-tl-md px-4 py-3 shadow-xs">
                          {msg.content ? (
                            <SafeMessageBody text={msg.content} />
                          ) : (
                            <div className="flex items-center gap-2 text-xs text-stone-500">
                              <span className="w-2 h-2 rounded-full bg-[#f05323] animate-pulse-dot" />
                              Calling Twiggy MCP tools…
                            </div>
                          )}

                          {msg.preview && (
                            <div className="mt-3 rounded-xl border border-orange-200 bg-[#fff9f6] p-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs">
                                <p className="font-semibold text-stone-900">
                                  {msg.preview.restaurant.name} · ₹{msg.preview.total} (~{msg.preview.eta_minutes}m ETA)
                                </p>
                                <p className="text-[11px] text-stone-500">
                                  Confirmation: <code className="font-mono">{msg.preview.confirmation_id}</code>
                                </p>
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => sendMessage('no, cancel that')}
                                  className="px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-600 hover:bg-stone-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => sendMessage('yes')}
                                  className="px-3 py-1.5 rounded-lg bg-[#f05323] hover:bg-[#d94316] text-white text-xs font-semibold cursor-pointer"
                                >
                                  {msg.preview.requires_high_value_ack ? 'Yes, confirm high-value' : 'Yes, place order'}
                                </button>
                              </div>
                            </div>
                          )}

                          {!msg.streaming && msg.content && (
                            <div className="mt-2 pt-1.5 border-t border-stone-100 flex items-center justify-between gap-2 text-[10.5px] text-stone-400">
                              <span>
                                {msg.engine || engineLabel}
                                {msg.latency_ms ? ` · ${msg.latency_ms} ms` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => speakText(msg.content)}
                                className="inline-flex items-center gap-1 hover:text-stone-700 cursor-pointer"
                                title="Read reply aloud"
                              >
                                <Volume2 className="w-3 h-3" /> Listen
                              </button>
                            </div>
                          )}
                        </div>

                        {msg.tool_calls && msg.tool_calls.length > 0 && (
                          <ToolTraceAccordion calls={msg.tool_calls} />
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

      {/* Composer */}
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
                : 'bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              listening
                ? 'Listening… speak your order'
                : 'Ask Genie in English or Hinglish… e.g. "kuch spicy under 300 in 30 mins"'
            }
            className="flex-1 rounded-xl border border-stone-200 bg-stone-50/70 focus:bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f05323]/25 focus:border-[#f05323]"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message"
            className="inline-flex items-center gap-1.5 bg-[#f05323] hover:bg-[#d94316] disabled:opacity-50 text-white font-semibold text-sm px-4 py-2.5 rounded-xl transition cursor-pointer shrink-0 shadow-sm"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
