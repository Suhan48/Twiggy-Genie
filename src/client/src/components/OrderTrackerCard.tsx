import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, MapPin, PackageCheck, Truck, XCircle } from 'lucide-react';
import { api, subscribeOrderStream } from '../api';
import type { Order, OrderStatus } from '../types';

const STAGES: Array<{ key: OrderStatus; label: string }> = [
  { key: 'PLACED', label: 'Placed' },
  { key: 'ACCEPTED', label: 'Accepted' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way' },
  { key: 'DELIVERED', label: 'Delivered' },
];

interface Props {
  initialOrder: Order;
  compact?: boolean;
  onUpdate?: (order: Order) => void;
}

export function OrderTrackerCard({ initialOrder, compact = false, onUpdate }: Props) {
  const [order, setOrder] = useState<Order>(initialOrder);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setOrder(initialOrder);
  }, [initialOrder]);

  useEffect(() => {
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return;
    const unsub = subscribeOrderStream(order.id, (next) => {
      setOrder(next);
      onUpdate?.(next);
      if (next.status === 'DELIVERED' || next.status === 'CANCELLED') {
        unsub();
      }
    });
    return unsub;
  }, [order.id]);

  const currentIdx = STAGES.findIndex((s) => s.key === order.status);
  const canCancel = !['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].includes(order.status);

  async function handleCancel() {
    setBusy(true);
    setError('');
    try {
      const updated = await api.cancelOrder(order.id, 'Cancelled by customer');
      setOrder(updated);
      onUpdate?.(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`rounded-2xl border bg-white ${
        order.status === 'CANCELLED'
          ? 'border-stone-200'
          : order.status === 'DELIVERED'
            ? 'border-emerald-200'
            : 'border-orange-200'
      } ${compact ? 'p-3.5' : 'p-5'} shadow-sm`}
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-sm text-[#17211c]">{order.restaurant_name}</span>
            <span
              className={`inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full ${
                order.status === 'CANCELLED'
                  ? 'bg-stone-100 text-stone-600'
                  : order.status === 'DELIVERED'
                    ? 'bg-emerald-50 text-[#2b6a4b]'
                    : 'bg-[#efeae0] text-[#c4542d]'
              }`}
            >
              {order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#c4542d] animate-pulse-dot" />
              )}
              {order.status.replace(/_/g, ' ')}
            </span>
          </div>
          <p className="text-xs text-[#686b78] mt-0.5">
            Order #{order.id} · ₹{order.total}
            {order.eta_minutes > 0 && order.status !== 'DELIVERED' && order.status !== 'CANCELLED'
              ? ` · Arriving in ~${order.eta_minutes} mins`
              : ''}
          </p>
        </div>
        {order.status === 'DELIVERED' && <CheckCircle2 className="w-5 h-5 text-[#2b6a4b] shrink-0" />}
        {order.status === 'CANCELLED' && <XCircle className="w-5 h-5 text-stone-400 shrink-0" />}
        {order.status === 'OUT_FOR_DELIVERY' && <Truck className="w-5 h-5 text-[#c4542d] shrink-0" />}
        {(order.status === 'PLACED' || order.status === 'ACCEPTED' || order.status === 'PREPARING') && (
          <PackageCheck className="w-5 h-5 text-[#c4542d] shrink-0" />
        )}
      </div>

      {order.status !== 'CANCELLED' && (
        <div className="mt-4 grid grid-cols-5 gap-1">
          {STAGES.map((stage, i) => {
            const done = currentIdx >= i;
            const active = currentIdx === i && order.status !== 'DELIVERED';
            return (
              <div key={stage.key} className="flex flex-col items-center text-center">
                <div
                  className={`h-1.5 w-full rounded-full transition-colors duration-300 ${
                    done ? 'bg-[#2b6a4b]' : 'bg-stone-200'
                  } ${active ? 'animate-pulse' : ''}`}
                />
                <span className={`text-[10px] mt-1 font-semibold ${done ? 'text-[#17211c]' : 'text-stone-400'}`}>
                  {stage.label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#686b78]">
        <span className="inline-flex items-center gap-1 truncate max-w-[65%]">
          <MapPin className="w-3 h-3 text-stone-400 shrink-0" />
          <span className="truncate">{order.delivery_address}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="px-1.5 py-0.5 rounded bg-stone-100 text-[#282c3f] text-[9.5px] font-bold">
            {order.payment_method === 'COD'
              ? 'CASH'
              : order.payment_status === 'REFUNDED_SIM'
                ? 'REFUNDED'
                : `${order.payment_method === 'UPI_SIM' ? 'UPI' : 'CARD'} PAID`}
          </span>
          <Clock className="w-3 h-3" />
          {order.items.reduce((s, i) => s + i.quantity, 0)}
        </span>
      </div>

      {!compact && order.items.length > 0 && (
        <div className="mt-3 pt-2.5 border-t border-stone-100 text-xs text-[#282c3f] space-y-1">
          {order.items.map((it) => (
            <div key={it.dish_id} className="flex justify-between">
              <span>{it.quantity}× {it.name}</span>
              <span className="font-bold">₹{it.line_total}</span>
            </div>
          ))}
        </div>
      )}

      {order.status !== 'CANCELLED' && order.status !== 'DELIVERED' && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#2b6a4b]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#2b6a4b] animate-pulse" />
          Live updates streaming into chat
        </p>
      )}

      {order.status_history.length > 0 && (
        <div className="mt-2 space-y-1">
          <p className="text-[11px] text-[#686b78]">
            {order.status_history[order.status_history.length - 1].message}
          </p>
          {order.status_history.length > 1 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {order.status_history.map((ev, idx) => (
                <span
                  key={idx}
                  className="text-[9.5px] px-1.5 py-0.5 rounded bg-[#f7f5f0] border border-[#e4ded2] text-[#5c635e]"
                  title={ev.message}
                >
                  {ev.status.replace(/_/g, ' ')} · {new Date(ev.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-2 text-[11px] text-rose-600">{error}</p>}

      {canCancel && (
        <div className="mt-3">
          <button
            type="button"
            disabled={busy}
            onClick={handleCancel}
            className="text-[11px] font-bold px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
          >
            Cancel order
          </button>
        </div>
      )}
    </div>
  );
}
