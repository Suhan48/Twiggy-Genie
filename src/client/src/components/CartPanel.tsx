import React, { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type { Cart, Order, OrderPreview, PaymentMethod } from '../types';

interface Props {
  cart: Cart | null;
  onCartChange: () => Promise<void>;
  onOrderPlaced: (order: Order) => void;
  onOpenGroupModal: () => void;
}

export function CartPanel({ cart, onCartChange, onOrderPlaced, onOpenGroupModal }: Props) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI_SIM');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function updateQty(dishId: string, nextQty: number) {
    setBusy(true);
    setError('');
    setPreview(null);
    setHighValueAck(false);
    try {
      await api.updateCartQty(dishId, nextQty);
      await onCartChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    setBusy(true);
    setError('');
    setPreview(null);
    setHighValueAck(false);
    try {
      await api.clearCart();
      await onCartChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Clear failed');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    setBusy(true);
    setError('');
    setHighValueAck(false);
    try {
      const p = await api.previewOrder();
      setPreview(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlaceOrder() {
    if (!preview) return;
    if (preview.requires_high_value_ack && !highValueAck) {
      setHighValueAck(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const order = await api.placeOrder(
        preview.confirmation_id,
        preview.requires_high_value_ack,
        undefined,
        paymentMethod
      );
      setPreview(null);
      setHighValueAck(false);
      await onCartChange();
      onOrderPlaced(order);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Order failed');
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  const isEmpty = !cart || cart.items.length === 0;

  return (
    <aside className="flex flex-col h-full bg-white border-l border-stone-200/80">
      <div className="px-4 py-3.5 border-b border-stone-200/80 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-[#fff2ec] text-[#f05323] flex items-center justify-center">
            <ShoppingBag className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display font-bold text-sm text-stone-900">Live Cart</h2>
            <p className="text-[11px] text-stone-500">
              {isEmpty ? 'No items yet' : `${cart.item_count} item(s) · ~${cart.eta_minutes}m`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenGroupModal}
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition cursor-pointer"
          title="Start or share a group order"
        >
          <Users className="w-3.5 h-3.5" /> Group
        </button>
      </div>

      <div className="flex-1 overflow-y-auto thin-scroll p-4 space-y-3">
        {isEmpty ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mb-3">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-stone-700">Your cart is empty</p>
            <p className="text-xs text-stone-500 mt-1 max-w-[200px]">
              Ask Genie to pick a meal or add safe dishes from the Explore tab.
            </p>
          </div>
        ) : (
          <>
            {cart.restaurant && (
              <div className="rounded-xl bg-stone-50 border border-stone-200/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-xs text-stone-900">{cart.restaurant.name}</p>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                    {cart.restaurant.cuisine}
                  </span>
                </div>
                <p className="text-[11px] text-stone-500 mt-1 inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {cart.restaurant.distance_km} km · ~{cart.eta_minutes} min ETA
                </p>
              </div>
            )}

            <div className="space-y-2">
              {cart.items.map((item) => (
                <div
                  key={item.dish_id}
                  className="rounded-xl border border-stone-200/70 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2.5 h-2.5 rounded-sm border shrink-0 flex items-center justify-center ${
                          item.veg_type === 'veg'
                            ? 'border-emerald-600'
                            : item.veg_type === 'egg'
                              ? 'border-amber-500'
                              : 'border-rose-600'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            item.veg_type === 'veg'
                              ? 'bg-emerald-600'
                              : item.veg_type === 'egg'
                                ? 'bg-amber-500'
                                : 'bg-rose-600'
                          }`}
                        />
                      </span>
                      <p className="text-xs font-semibold text-stone-900 truncate">{item.name}</p>
                    </div>
                    <p className="text-[11px] text-stone-500 mt-0.5">
                      ₹{item.unit_price} each{item.jain_friendly ? ' · Jain' : ''} · spice {item.spice_level}/5
                    </p>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <div className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-50">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                        aria-label={`Decrease ${item.name}`}
                        className="p-1 hover:bg-stone-200/70 rounded-l-lg cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="px-2 text-xs font-bold">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                        aria-label={`Increase ${item.name}`}
                        className="p-1 hover:bg-stone-200/70 rounded-r-lg cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="text-xs font-semibold text-stone-800">₹{item.line_total}</span>
                  </div>
                </div>
              ))}
            </div>

            {cart.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] p-2.5"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}

            {preview && (
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Preview verified in code
                </div>
                <p className="text-emerald-900/80 break-all">
                  Confirmation ID: <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[10px]">{preview.confirmation_id}</code>
                </p>
                <p className="text-emerald-900/80">
                  Address: {preview.delivery_address}
                </p>
                <div className="pt-2 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-stone-500">
                    Payment (Simulated checkout)
                  </p>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['UPI_SIM', 'UPI (Sim)'],
                        ['CARD_SIM', 'Card (Sim)'],
                        ['COD', 'Cash (COD)'],
                      ] as Array<[PaymentMethod, string]>
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`px-1.5 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                          paymentMethod === m
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-white text-stone-600 border-stone-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-stone-500">No real money is charged in simulation mode.</p>
                </div>
                {preview.requires_high_value_ack && (
                  <p className="font-semibold text-amber-800 pt-1">
                    {highValueAck
                      ? `Second confirmation armed: click below to place ₹${preview.total} order.`
                      : `Total ₹${preview.total} exceeds ₹${preview.high_value_threshold}. Double-confirm required.`}
                  </p>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] p-2.5">
                {error}
              </div>
            )}
          </>
        )}
      </div>

      {!isEmpty && (
        <div className="border-t border-stone-200/80 p-4 space-y-3 bg-stone-50/60">
          <div className="space-y-1 text-xs">
            <div className="flex justify-between text-stone-600">
              <span>Subtotal</span>
              <span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-stone-600">
              <span>Delivery fee</span>
              <span>{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
            </div>
            <div className="flex justify-between text-stone-600">
              <span>Taxes (5%)</span>
              <span>₹{cart.tax}</span>
            </div>
            <div className="flex justify-between font-display font-bold text-sm text-stone-900 pt-1.5 border-t border-stone-200">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>
          </div>

          {!preview ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={clearAll}
                className="p-2.5 rounded-xl border border-stone-200 text-stone-500 hover:bg-stone-100 hover:text-rose-600 transition cursor-pointer"
                aria-label="Clear cart"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePreview}
                className="flex-1 bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold py-2.5 rounded-xl transition cursor-pointer"
              >
                Preview order & get confirmation ID
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => { setPreview(null); setHighValueAck(false); }}
                className="px-3 py-2.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-600 hover:bg-stone-100 cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePlaceOrder}
                className={`flex-1 text-white text-xs font-semibold py-2.5 rounded-xl transition cursor-pointer shadow-md ${
                  preview.requires_high_value_ack && highValueAck
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-[#f05323] hover:bg-[#d94316]'
                }`}
              >
                {busy
                  ? 'Placing…'
                  : preview.requires_high_value_ack
                    ? highValueAck
                      ? `Confirm High-Value Order (₹${preview.total})`
                      : `Review High-Value Check (₹${preview.total})`
                    : `Place Order · ₹${preview.total}`}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
