import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { api, streamGenieChat } from '../api';
import { formatEtaRange, getDishPhoto } from '../foodPhotos';
import type {
  CandidateDish,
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

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.includes('|');
}

function isTableSeparator(line: string): boolean {
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line.trim());
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function formatSpiceLabel(spice: number): { text: string; tone: string } {
  if (spice >= 5) return { text: 'Extra hot', tone: 'bg-rose-50 text-rose-700' };
  if (spice === 4) return { text: 'Hot', tone: 'bg-orange-50 text-[#c4542d]' };
  if (spice === 3) return { text: 'Spicy', tone: 'bg-amber-50 text-amber-800' };
  if (spice === 2) return { text: 'Medium', tone: 'bg-stone-100 text-stone-700' };
  return { text: 'Mild', tone: 'bg-[#e6efe9] text-[#2b6a4b]' };
}

/**
 * Renders assistant replies cleanly as warm editorial prose, lists, and sleek rounded
 * rows if an LLM ever outputs a Markdown table (never raw | pipe | text).
 */
function SafeMessageBody({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      blocks.push(<div key={`sp_${i}`} className="h-1" />);
      i++;
      continue;
    }

    // Intercept Markdown tables and render them as appetizing editorial cards/rows
    if (isTableRow(trimmed) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(parseTableCells(lines[i]));
        i++;
      }
      const restIdx = headers.findIndex((h) => /restaurant|kitchen|place/i.test(h));
      const dishIdx = headers.findIndex((h) => /dish|item|name/i.test(h));
      const priceIdx = headers.findIndex((h) => /price|₹|cost|total/i.test(h));
      const etaIdx = headers.findIndex((h) => /eta|time|delivery/i.test(h));
      const spiceIdx = headers.findIndex((h) => /spice/i.test(h));

      blocks.push(
        <div key={`tbl_${i}`} className="my-2 grid sm:grid-cols-2 gap-2">
          {rows.map((cells, rIdx) => {
            const dishName = dishIdx >= 0 ? cells[dishIdx].replace(/\*\*/g, '') : '';
            const restName =
              restIdx >= 0 ? cells[restIdx].replace(/\s*\(R\d{3}\)\s*/gi, '').replace(/\*\*/g, '').trim() : '';
            const price = priceIdx >= 0 ? cells[priceIdx].replace(/[₹*]/g, '').trim() : '';
            const eta = etaIdx >= 0 ? cells[etaIdx] : '';
            const spiceNum = spiceIdx >= 0 ? parseInt(cells[spiceIdx], 10) : NaN;
            if (dishName && restName) {
              const spiceInfo = Number.isFinite(spiceNum) ? formatSpiceLabel(spiceNum) : null;
              return (
                <div
                  key={rIdx}
                  className="rounded-xl border border-[#e4ded2] bg-[#faf8f4] p-2.5 flex items-center gap-2.5"
                >
                  <img
                    src={getDishPhoto(dishName)}
                    alt={dishName}
                    className="w-12 h-12 rounded-lg object-cover shrink-0 border border-[#e4ded2]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-semibold text-[#17211c] truncate">{dishName}</p>
                    <p className="text-[10.5px] text-[#64695f] truncate">{restName}</p>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      {price && <span className="text-[11.5px] font-bold text-[#17211c]">₹{price}</span>}
                      {eta && <span className="text-[10px] text-[#6a7068]">· {eta}</span>}
                      {spiceInfo && (
                        <span className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-semibold ${spiceInfo.tone}`}>
                          {spiceInfo.text}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <div
                key={rIdx}
                className="rounded-xl border border-[#e4ded2] bg-[#faf8f4] px-3 py-2 text-xs text-[#26312c]"
              >
                {cells
                  .filter((_, ci) => headers[ci] && !/^#$/.test(headers[ci]))
                  .map((c, ci) => renderInlineMarkdown(c))
                  .reduce<React.ReactNode[]>((acc, el, ci) => (ci === 0 ? [el] : [...acc, ' · ', el]), [])}
              </div>
            );
          })}
        </div>
      );
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      blocks.push(
        <p key={`h_${i}`} className="font-display font-semibold text-[14.5px] text-[#17211c] pt-1">
          {renderInlineMarkdown(trimmed.replace(/^#{1,3}\s+/, ''))}
        </p>
      );
      i++;
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
      blocks.push(
        <div key={`li_${i}`} className="flex gap-2 pl-1">
          <span className="text-[#c4542d] font-bold shrink-0">·</span>
          <span>{renderInlineMarkdown(trimmed.slice(2))}</span>
        </div>
      );
      i++;
      continue;
    }

    blocks.push(<p key={`p_${i}`}>{renderInlineMarkdown(raw)}</p>);
    i++;
  }

  return <div className="space-y-1.5 text-[14px] leading-relaxed text-[#26312c]">{blocks}</div>;
}

function ActivityAccordion({
  calls,
  engine,
  latencyMs,
  streaming,
}: {
  calls: ToolTraceEntry[];
  engine?: string;
  latencyMs?: number;
  streaming?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (calls.length === 0) return null;

  const totalMs = latencyMs ?? calls.reduce((s, c) => s + (c.duration_ms || 0), 0);

  return (
    <div className="mt-1.5 text-[11px] text-[#6a7068]">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 hover:text-[#17211c] font-medium cursor-pointer"
        >
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          {open ? 'Hide tool trace' : `Tool trace (${calls.length})`}
        </button>

        {/* Compact inline pill preview so tool calls are readable even when collapsed */}
        <div className="flex flex-wrap items-center gap-1">
          {calls.map((c, idx) => (
            <span
              key={idx}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border ${
                c.ok
                  ? 'bg-[#e6efe9]/60 border-[#cde0d3] text-[#2b6a4b]'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {c.ok ? '✓' : '✕'} {c.tool.replace(/_/g, ' ')}
            </span>
          ))}
        </div>

        {!streaming && (totalMs > 0 || engine) && (
          <span className="text-[10px] text-[#8c918b] ml-auto">
            {engine ? engine.split(' ')[0] : ''}
            {engine && totalMs > 0 ? ' · ' : ''}
            {totalMs > 0 ? `${totalMs}ms` : ''}
          </span>
        )}
      </div>

      {open && (
        <div className="mt-1.5 rounded-2xl border border-[#e4ded2] bg-white divide-y divide-[#efebe3] overflow-hidden">
          {calls.map((c, idx) => (
            <div key={idx} className="px-3.5 py-2.5 flex items-start gap-2.5">
              {c.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2b6a4b] shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-[#17211c]">
                    {STEP_LABELS[c.tool] || c.tool.replace(/_/g, ' ')}{' '}
                    <code className="text-[10px] font-mono text-[#7a7f78] font-normal">({c.tool})</code>
                  </p>
                  <span className="text-[10px] font-mono text-[#8c918b] shrink-0">{c.duration_ms}ms</span>
                </div>
                <p className={`text-[11px] ${c.ok ? 'text-[#6a7068]' : 'text-rose-600'}`}>
                  {c.ok ? c.summary : c.error || c.summary}
                </p>
                {c.args && Object.keys(c.args).length > 0 && (
                  <p className="mt-0.5 text-[10px] font-mono text-[#8c918b] truncate">
                    args: {JSON.stringify(c.args)}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function VoiceMessageBubble({
  audioUrl,
  durationSec,
  transcript,
}: {
  audioUrl?: string;
  durationSec?: number;
  transcript: string;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.play().then(() => setPlaying(true)).catch(() => {});
    }
  }

  const mm = Math.floor((durationSec || 0) / 60);
  const ss = String((durationSec || 0) % 60).padStart(2, '0');

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2.5">
        {audioUrl ? (
          <>
            <audio
              ref={audioRef}
              src={audioUrl}
              onEnded={() => setPlaying(false)}
              className="hidden"
            />
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause voice message' : 'Play voice message'}
              className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
          </>
        ) : (
          <Mic className="w-3.5 h-3.5 text-amber-200 shrink-0" />
        )}
        <div className="flex items-center gap-0.5 h-4" aria-hidden="true">
          {[6, 12, 9, 14, 7, 13, 10, 8, 12, 6, 10, 14, 8].map((h, i) => (
            <span
              key={i}
              style={{ height: `${h}px` }}
              className={`w-0.5 rounded-full ${playing ? 'bg-amber-300 animate-pulse' : 'bg-white/60'}`}
            />
          ))}
        </div>
        <span className="text-[11px] font-mono text-white/80 ml-1">
          {durationSec ? `${mm}:${ss}` : 'Voice'}
        </span>
      </div>
      <p className="text-[13px] text-white/95 leading-snug">{transcript}</p>
    </div>
  );
}

function formatTimer(sec: number) {
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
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
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [addingId, setAddingId] = useState('');

  // True Voice Message recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');

  const bottomRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const transcriptRef = useRef('');
  const recordStartRef = useRef(0);
  const cancelRecordingRef = useRef(false);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    if (initialPrompt && !busy) {
      onClearInitialPrompt?.();
      sendMessage(initialPrompt);
    }
  }, [initialPrompt]);

  useEffect(() => {
    return () => {
      cleanupStream();
    };
  }, []);

  function cleanupStream() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      recognitionRef.current?.abort();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    mediaRecorderRef.current = null;
  }

  function showNotice(text: string) {
    setVoiceNotice(text);
    window.setTimeout(() => setVoiceNotice(''), 4500);
  }

  async function quickAddDish(dishId: string) {
    setAddingId(dishId);
    try {
      await api.addToCart(dishId, 1, true);
      await onCartRefresh();
    } finally {
      setAddingId('');
    }
  }

  function speakText(text: string) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/\*\*|`|\*/g, '').replace(/\n+/g, '. ');
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }

  async function sendMessage(
    text: string,
    voiceMeta?: { isVoice: boolean; audioUrl?: string; durationSec?: number }
  ) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setInput('');
    setBusy(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed,
      isVoice: voiceMeta?.isVoice,
      audioUrl: voiceMeta?.audioUrl,
      voiceDurationSec: voiceMeta?.durationSec,
    };
    const botId = `a_${Date.now()}`;
    const placeholder: ChatMessage = {
      id: botId,
      role: 'assistant',
      content: '',
      tool_calls: [],
      candidates: [],
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, placeholder]);

    let finalText = '';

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
        } else if (type === 'candidates') {
          const items = (data.items as CandidateDish[]) || [];
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, candidates: items } : m))
          );
        } else if (type === 'delta') {
          const chunk = String(data.text || '');
          finalText += chunk;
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
                    engine: typeof data.engine === 'string' ? data.engine : m.engine,
                    latency_ms: typeof data.latency_ms === 'number' ? data.latency_ms : m.latency_ms,
                  }
                : m
            )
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

      if (voiceMeta?.isVoice && autoSpeak && finalText.trim()) {
        speakText(finalText);
      }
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

  async function startVoiceRecording() {
    if (recording || busy) return;
    cancelRecordingRef.current = false;
    transcriptRef.current = '';
    setLiveTranscript('');
    setRecordSeconds(0);
    audioChunksRef.current = [];

    // 1. Start real microphone audio capture (for playable bubble + server STT fallback)
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        if (typeof MediaRecorder !== 'undefined') {
          const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : MediaRecorder.isTypeSupported('audio/mp4')
                ? 'audio/mp4'
                : '';
          const mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
          mr.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
          };
          mr.start(250);
          mediaRecorderRef.current = mr;
        }
      }
    } catch {
      showNotice('Microphone permission was denied. Allow mic access in your browser to send voice messages.');
      return;
    }

    // 2. Simultaneously run live SpeechRecognition for instant zero-latency transcript
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: {
          results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
        }) => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: {
          results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
        }) => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (Rec) {
      try {
        const rec = new Rec();
        rec.lang = 'en-IN';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (e) => {
          let full = '';
          for (let i = 0; i < e.results.length; i++) {
            full += e.results[i][0].transcript + ' ';
          }
          const clean = full.trim();
          transcriptRef.current = clean;
          setLiveTranscript(clean);
        };
        rec.onerror = () => {};
        rec.start();
        recognitionRef.current = rec;
      } catch {
        // MediaRecorder still works cleanly with /api/agent/voice
      }
    }

    recordStartRef.current = Date.now();
    setRecording(true);
    timerRef.current = window.setInterval(() => {
      setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
    }, 500);
  }

  function cancelVoiceRecording() {
    cancelRecordingRef.current = true;
    try {
      mediaRecorderRef.current?.stop();
    } catch {
      // ignore
    }
    cleanupStream();
    setRecording(false);
    setLiveTranscript('');
    setRecordSeconds(0);
  }

  async function finishAndSendVoice() {
    if (!recording) return;
    const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));

    // Allow SpeechRecognition one tiny beat to flush final words
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }

    const mr = mediaRecorderRef.current;
    const audioBlob: Blob | null = await new Promise((resolve) => {
      if (!mr || mr.state === 'inactive') {
        resolve(audioChunksRef.current.length ? new Blob(audioChunksRef.current, { type: 'audio/webm' }) : null);
        return;
      }
      mr.onstop = () => {
        const mime = mr.mimeType || 'audio/webm';
        resolve(audioChunksRef.current.length ? new Blob(audioChunksRef.current, { type: mime }) : null);
      };
      try {
        mr.stop();
      } catch {
        resolve(null);
      }
    });

    await new Promise((r) => setTimeout(r, 180));
    const spokenText = transcriptRef.current.trim();
    cleanupStream();
    setRecording(false);
    setLiveTranscript('');
    setRecordSeconds(0);

    if (cancelRecordingRef.current) return;

    const audioUrl = audioBlob ? URL.createObjectURL(audioBlob) : undefined;

    if (spokenText) {
      await sendMessage(spokenText, { isVoice: true, audioUrl, durationSec });
      return;
    }

    // Fallback to server-side Gemini/Whisper audio transcription when browser speech recognition produced no text
    if (audioBlob) {
      try {
        const dataUrl: string = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = reject;
          reader.readAsDataURL(audioBlob);
        });
        const resp = await api.transcribeVoice({
          audio_base64: dataUrl,
          mime_type: audioBlob.type || 'audio/webm',
        });
        if (resp.transcript) {
          await sendMessage(resp.transcript, { isVoice: true, audioUrl, durationSec });
        } else {
          showNotice('Could not hear clear speech. Please try recording again.');
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Could not transcribe voice message.');
      }
    } else {
      showNotice('No audio captured. Please speak closer to your microphone.');
    }
  }

  const quickChips = suggestions?.recommended_prompts?.slice(0, 4) || [
    'Something spicy under ₹300 arriving fast',
    'Kuch tasty veg dikhao under ₹350',
    'Show me top rated dishes',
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
          <button
            type="button"
            onClick={() => setAutoSpeak((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer ${
              autoSpeak
                ? 'bg-[#efeae0] border-[#d9d0c1] text-[#17211c]'
                : 'bg-white border-[#e4ded2] text-[#7a7f78]'
            }`}
            title="Speak replies automatically after voice messages"
          >
            {autoSpeak ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
            Voice replies
          </button>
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
              <RotateCcw className="w-3 h-3" /> New
            </button>
          )}
        </div>
      </div>

      {/* Main conversation / AI-first home canvas */}
      <div className="flex-1 overflow-y-auto thin-scroll px-5 md:px-8 py-6" aria-live="polite">
        {messages.length === 0 ? (
          <div className="max-w-4xl mx-auto space-y-8 pb-4">
            <div className="grid md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-3">
                <p className="text-[11px] uppercase tracking-[0.2em] font-semibold text-[#c4542d]">
                  Twiggy Genie · Voice & Chat Ordering
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#17211c] leading-[1.12]">
                  Good {suggestions?.meal_slot === 'Breakfast' ? 'morning' : suggestions?.meal_slot === 'Lunch' ? 'afternoon' : 'evening'}, {user.name.split(' ')[0]}. What sounds good?
                </h1>
                <p className="text-sm text-[#5c635e] leading-relaxed max-w-lg">
                  {suggestions?.weather.advisory ||
                    'Type or send a voice message in English or Hinglish — ask by mood, dish, budget, or time.'}
                </p>
              </div>

              <div className="md:col-span-5">
                <div className="relative h-44 md:h-48 rounded-3xl overflow-hidden border border-[#e4ded2] shadow-sm">
                  <img
                    src="/images/dining-hero.jpg"
                    alt="Freshly prepared Indian dishes arranged on linen"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#17211c]/65 via-transparent to-transparent" />
                  <p className="absolute bottom-3 left-4 right-4 text-xs text-white/95 font-medium">
                    120 kitchens across 6 cities, tailored to your profile
                  </p>
                </div>
              </div>
            </div>

            {voiceNotice && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs px-4 py-2.5">
                {voiceNotice}
              </div>
            )}

            {/* Inline command bar with real Voice Message recorder */}
            {recording ? (
              <div className="rounded-2xl bg-[#17211c] text-white p-3 flex flex-wrap items-center justify-between gap-3 shadow-lg">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <span className="font-mono text-xs font-semibold shrink-0">{formatTimer(recordSeconds)}</span>
                  <div className="flex items-center gap-0.5 h-5 shrink-0" aria-hidden="true">
                    {[8, 16, 10, 18, 12, 16, 8, 14, 10, 16].map((h, i) => (
                      <span
                        key={i}
                        style={{ height: `${h}px` }}
                        className="w-0.5 rounded-full bg-[#e98e6a] animate-pulse"
                      />
                    ))}
                  </div>
                  <p className="text-xs text-white/85 truncate">
                    {liveTranscript || 'Listening… speak your order'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={cancelVoiceRecording}
                    className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    aria-label="Cancel recording"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={finishAndSendVoice}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#c4542d] hover:bg-[#a64321] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" /> Send voice
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendMessage(input);
                }}
                className="rounded-2xl bg-white border border-[#ddd5c7] shadow-[0_8px_28px_rgba(23,33,28,0.06)] p-2 flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={startVoiceRecording}
                  aria-label="Record voice message"
                  title="Send a voice message"
                  className="p-3 rounded-xl bg-[#f7f5f0] hover:bg-[#efeae0] text-[#c4542d] transition shrink-0 cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                </button>
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder='Ask anything — "show cheap options", "comfort food tonight", or tap mic to speak'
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
            )}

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
                    {msg.isVoice ? (
                      <VoiceMessageBubble
                        audioUrl={msg.audioUrl}
                        durationSec={msg.voiceDurationSec}
                        transcript={msg.content}
                      />
                    ) : (
                      msg.content
                    )}
                  </div>
                ) : (
                  <div className="max-w-[94%] w-full space-y-2">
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
                              {msg.tool_calls && msg.tool_calls.length > 0
                                ? `${STEP_LABELS[msg.tool_calls[msg.tool_calls.length - 1].tool] || 'Working on your request'}…`
                                : 'Thinking & checking live kitchens…'}
                            </div>
                          )}

                          {/* Inline tappable editorial dish cards when Genie suggests dishes */}
                          {msg.candidates && msg.candidates.length > 0 && (
                            <div className="mt-3.5 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                              {msg.candidates.map((c) => {
                                const spiceBadge = formatSpiceLabel(c.spice_level);
                                return (
                                  <div
                                    key={c.dish_id}
                                    className="group rounded-2xl border border-[#e4ded2] bg-[#faf8f4] hover:bg-white hover:shadow-sm overflow-hidden transition flex flex-col"
                                  >
                                    <div className="relative h-28 overflow-hidden bg-[#efeae0]">
                                      <img
                                        src={getDishPhoto(c.name, c.cuisine)}
                                        alt={c.name}
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                      />
                                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-full bg-[#17211c]/80 backdrop-blur-xs text-white text-[10px] font-medium">
                                        {formatEtaRange(c.eta_minutes)}
                                      </span>
                                      <span
                                        className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold shadow-xs ${spiceBadge.tone}`}
                                      >
                                        {spiceBadge.text}
                                      </span>
                                    </div>
                                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                                      <div>
                                        <div className="flex items-center gap-1.5">
                                          <span
                                            className={`w-2.5 h-2.5 rounded-xs border shrink-0 flex items-center justify-center ${
                                              c.veg_type === 'veg'
                                                ? 'border-[#2b6a4b]'
                                                : c.veg_type === 'egg'
                                                  ? 'border-amber-600'
                                                  : 'border-rose-600'
                                            }`}
                                          >
                                            <span
                                              className={`w-1 h-1 rounded-full ${
                                                c.veg_type === 'veg'
                                                  ? 'bg-[#2b6a4b]'
                                                  : c.veg_type === 'egg'
                                                    ? 'bg-amber-600'
                                                    : 'bg-rose-600'
                                              }`}
                                            />
                                          </span>
                                          <p className="text-xs font-semibold text-[#17211c] truncate">{c.name}</p>
                                        </div>
                                        <p className="text-[10.5px] text-[#64695f] truncate mt-0.5">
                                          {c.restaurant_name} · ★{c.rating}
                                        </p>
                                      </div>
                                      <div className="flex items-center justify-between pt-0.5">
                                        <span className="text-xs font-bold text-[#17211c]">₹{c.price}</span>
                                        <button
                                          type="button"
                                          disabled={addingId === c.dish_id}
                                          onClick={() => quickAddDish(c.dish_id)}
                                          className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full bg-[#17211c] hover:bg-[#c4542d] text-white text-[10.5px] font-semibold transition cursor-pointer"
                                        >
                                          <Plus className="w-2.5 h-2.5" /> Add
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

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
                          <ActivityAccordion
                            calls={msg.tool_calls}
                            engine={msg.engine}
                            latencyMs={msg.latency_ms}
                            streaming={msg.streaming}
                          />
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

      {/* Persistent bottom composer during active chat */}
      {messages.length > 0 && (
        <div className="p-3.5 bg-white border-t border-[#e4ded2]">
          {voiceNotice && (
            <p className="text-[11px] text-amber-800 mb-2 text-center">{voiceNotice}</p>
          )}
          {recording ? (
            <div className="max-w-3xl mx-auto rounded-full bg-[#17211c] text-white px-4 py-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                <span className="font-mono text-xs shrink-0">{formatTimer(recordSeconds)}</span>
                <p className="text-xs text-white/85 truncate">
                  {liveTranscript || 'Listening… speak now'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={cancelVoiceRecording}
                  className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 cursor-pointer"
                  aria-label="Cancel voice message"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={finishAndSendVoice}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#c4542d] hover:bg-[#a64321] text-xs font-semibold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="max-w-3xl mx-auto flex items-center gap-2"
            >
              <button
                type="button"
                onClick={startVoiceRecording}
                aria-label="Record voice message"
                title="Send a voice message"
                className="p-2.5 rounded-full border bg-[#f7f5f0] border-[#e4ded2] text-[#c4542d] hover:bg-[#efeae0] transition shrink-0 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Ask anything, swap items, say "the first one", or tap mic to speak…'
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
          )}
        </div>
      )}
    </div>
  );
}
