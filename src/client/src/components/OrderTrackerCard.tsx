import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, FastForward, MapPin, PackageCheck, Truck, XCircle } from 'lucide-react';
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
    });
    return unsub;
  }, [order.id, order.status]);

  const currentIdx = STAGES.findIndex((s) => s.key === order.status);
  const canCancel = !['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].includes(order.status);
  const canAdvance = !['DELIVERED', 'CANCELLED'].includes(order.status);

  async function handleCancel() {
    setBusy(true);
    setError('');
    try {
      const updated = await api.cancelOrder(order.id, 'Cancelled from tracker');
      setOrder(updated);
      onUpdate?.(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvance() {
    setBusy(true);
    setError('');
    try {
      const updated = await api.advanceOrder(order.id);
      setOrder(updated);
      onUpdate?.(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Advance failed');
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
            ? 'border-emerald-200 bg-emerald-50/30'
            : 'border-orange-200'
      } ${compact ? 'p-3.5' : 'p-4'} shadow-sm`}
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-sm text-stone-900">{order.id}</span>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                order.status === 'CANCELLED'
                  ? 'bg-stone-100 text-stone-600'
                  : order.status === 'DELIVERED'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-orange-100 text-[#d94316]'
              }`}
            >
              {order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#f05323] animate-pulse-dot" />
              )}
              {order.status.replace(/_/g, ' ')}
            </span>
          </div>
          <p className="text-xs text-stone-500 mt-0.5">
            {order.restaurant_name} · ₹{order.total}
            {order.eta_minutes > 0 && order.status !== 'DELIVERED' && order.status !== 'CANCELLED'
              ? ` · ~${order.eta_minutes} min ETA`
              : ''}
          </p>
        </div>
        {order.status === 'DELIVERED' && <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />}
        {order.status === 'CANCELLED' && <XCircle className="w-5 h-5 text-stone-400 shrink-0" />}
        {order.status === 'OUT_FOR_DELIVERY' && <Truck className="w-5 h-5 text-[#f05323] shrink-0" />}
        {(order.status === 'PLACED' || order.status === 'ACCEPTED' || order.status === 'PREPARING') && (
          <PackageCheck className="w-5 h-5 text-[#f05323] shrink-0" />
        )}
      </div>

      {order.status !== 'CANCELLED' && (
        <div className="mt-3.5 grid grid-cols-5 gap-1">
          {STAGES.map((stage, i) => {
            const done = currentIdx >= i;
            const active = currentIdx === i && order.status !== 'DELIVERED';
            return (
              <div key={stage.key} className="flex flex-col items-center text-center">
                <div
                  className={`h-1.5 w-full rounded-full transition-colors duration-300 ${
                    done ? 'bg-[#f05323]' : 'bg-stone-200'
                  } ${active ? 'animate-pulse' : ''}`}
                />
                <span className={`text-[10px] mt-1 font-medium ${done ? 'text-stone-900' : 'text-stone-400'}`}>
                  {stage.label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600">
        <span className="inline-flex items-center gap-1 truncate max-w-[60%]">
          <MapPin className="w-3 h-3 text-stone-400 shrink-0" />
          <span className="truncate">{order.delivery_address}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-stone-500">
          <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 text-[9.5px] font-semibold">
            {order.payment_method === 'COD'
              ? 'COD'
              : order.payment_status === 'REFUNDED_SIM'
                ? 'REFUNDED (SIM)'
                : `${order.payment_method === 'UPI_SIM' ? 'UPI' : 'CARD'} PAID (SIM)`}
          </span>
          <Clock className="w-3 h-3" />
          {order.items.reduce((s, i) => s + i.quantity, 0)}
        </span>
      </div>

      {!compact && order.items.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-stone-100 text-xs text-stone-600 space-y-1">
          {order.items.map((it) => (
            <div key={it.dish_id} className="flex justify-between">
              <span>
                {it.quantity}× {it.name}
              </span>
              <span className="font-medium">₹{it.line_total}</span>
            </div>
          ))}
        </div>
      )}

      {order.status_history.length > 0 && (
        <p className="mt-2 text-[11px] text-stone-500 italic">
          {order.status_history[order.status_history.length - 1].message}
          {order.status !== 'DELIVERED' && order.status !== 'CANCELLED' ? ' · Simulated lifecycle' : ''}
        </p>
      )}

      {error && <p className="mt-2 text-[11px] text-rose-600">{error}</p>}

      {(canAdvance || canCancel) && (
        <div className="mt-3 flex items-center gap-2">
          {canAdvance && (
            <button
              type="button"
              disabled={busy}
              onClick={handleAdvance}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition cursor-pointer"
            >
              <FastForward className="w-3 h-3" /> Simulate next stage
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={busy}
              onClick={handleCancel}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              Cancel order
            </button>
          )}
        </div>
      )}
    </div>
  );
}
