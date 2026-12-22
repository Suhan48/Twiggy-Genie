import React, { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { formatEtaRange } from '../cuisineMeta';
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
      setError(e instanceof Error ? e.message : 'Could not clear cart');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckout() {
    setBusy(true);
    setError('');
    setHighValueAck(false);
    try {
      const p = await api.previewOrder();
      setPreview(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout preview failed');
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
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#fff4ea] text-[#fc8019] flex items-center justify-center">
            <ShoppingBag className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display font-extrabold text-sm text-[#02060c]">Your Cart</h2>
            <p className="text-[11px] text-[#686b78]">
              {isEmpty ? 'Empty cart' : `${cart.item_count} item(s) · ${formatEtaRange(cart.eta_minutes)}`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenGroupModal}
          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-[#f4f5f7] hover:bg-stone-200 text-[#282c3f] transition cursor-pointer"
          title="Start a group order"
        >
          <Users className="w-3.5 h-3.5" /> Group
        </button>
      </div>

      <div className="flex-1 overflow-y-auto thin-scroll p-4 space-y-3.5">
        {isEmpty ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
            <div className="w-16 h-16 rounded-full bg-[#fff4ea] text-[#fc8019] flex items-center justify-center mb-3 text-3xl">
              🛍️
            </div>
            <p className="text-sm font-bold text-[#02060c]">Your cart is empty</p>
            <p className="text-xs text-[#686b78] mt-1 max-w-[200px]">
              Good food is always cooking. Add dishes from a restaurant or ask Genie!
            </p>
          </div>
        ) : (
          <>
            {cart.restaurant && (
              <div className="pb-3 border-b border-stone-200/80">
                <p className="font-display font-bold text-sm text-[#02060c]">{cart.restaurant.name}</p>
                <p className="text-[11px] text-[#686b78] mt-0.5 inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {formatEtaRange(cart.eta_minutes)} · {cart.restaurant.distance_km} km
                </p>
              </div>
            )}

            <div className="space-y-3">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-start gap-2">
                    <span
                      className={`mt-1 w-3 h-3 rounded-sm border shrink-0 flex items-center justify-center ${
                        item.veg_type === 'veg' ? 'border-[#1ba672]' : item.veg_type === 'egg' ? 'border-amber-500' : 'border-rose-600'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          item.veg_type === 'veg' ? 'bg-[#1ba672]' : item.veg_type === 'egg' ? 'bg-amber-500' : 'bg-rose-600'
                        }`}
                      />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#282c3f] truncate">{item.name}</p>
                      <p className="text-[10.5px] text-[#686b78]">₹{item.unit_price}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="inline-flex items-center rounded-lg border border-stone-200 bg-white text-[#1ba672] font-bold">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                        aria-label={`Decrease ${item.name}`}
                        className="px-1.5 py-1 hover:bg-emerald-50 rounded-l-lg cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="px-1.5 text-xs">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                        aria-label={`Increase ${item.name}`}
                        className="px-1.5 py-1 hover:bg-emerald-50 rounded-r-lg cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="text-xs font-bold text-[#282c3f] w-11 text-right">₹{item.line_total}</span>
                  </div>
                </div>
              ))}
            </div>

            {cart.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] p-2.5"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                <span>{w}</span>
              </div>
            ))}

            {preview && (
              <div className="rounded-xl bg-[#f4f5f7] border border-stone-200 p-3 space-y-2 text-[11px]">
                <p className="font-bold text-[#02060c]">Delivering to</p>
                <p className="text-[#686b78]">{preview.delivery_address}</p>
                <div className="pt-1 space-y-1.5">
                  <p className="font-bold text-[#02060c]">Payment method</p>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['UPI_SIM', 'UPI'],
                        ['CARD_SIM', 'Card'],
                        ['COD', 'Cash'],
                      ] as Array<[PaymentMethod, string]>
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`px-2 py-1.5 rounded-lg text-[10.5px] font-bold border cursor-pointer ${
                          paymentMethod === m
                            ? 'bg-[#02060c] text-white border-[#02060c]'
                            : 'bg-white text-[#282c3f] border-stone-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {preview.requires_high_value_ack && (
                  <p className="font-bold text-amber-800 pt-1">
                    {highValueAck
                      ? `Tap confirm to place your ₹${preview.total} order.`
                      : `This order is above ₹${preview.high_value_threshold}. Please confirm once more before placing.`}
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
        <div className="border-t border-stone-200/80 p-4 space-y-3 bg-white">
          <div className="space-y-1.5 text-xs">
            <p className="font-bold text-[#02060c] text-[11px] uppercase tracking-wider mb-1">Bill Details</p>
            <div className="flex justify-between text-[#686b78]">
              <span>Item Total</span>
              <span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-[#686b78]">
              <span>Delivery Fee</span>
              <span className={cart.delivery_fee === 0 ? 'text-[#1ba672] font-bold' : ''}>
                {cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}
              </span>
            </div>
            <div className="flex justify-between text-[#686b78]">
              <span>GST & Charges</span>
              <span>₹{cart.tax}</span>
            </div>
            <div className="flex justify-between font-display font-extrabold text-sm text-[#02060c] pt-2 border-t border-stone-200">
              <span>TO PAY</span>
              <span>₹{cart.total}</span>
            </div>
          </div>

          {!preview ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={clearAll}
                className="p-2.5 rounded-xl border border-stone-200 text-[#686b78] hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer"
                aria-label="Clear cart"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckout}
                className="flex-1 bg-[#1ba672] hover:bg-[#158e61] text-white text-xs font-extrabold uppercase tracking-wide py-3 rounded-xl transition cursor-pointer shadow-sm"
              >
                Proceed to Checkout
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => { setPreview(null); setHighValueAck(false); }}
                className="px-3 py-3 rounded-xl border border-stone-200 text-xs font-bold text-[#686b78] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePlaceOrder}
                className={`flex-1 text-white text-xs font-extrabold uppercase tracking-wide py-3 rounded-xl transition cursor-pointer shadow-md ${
                  preview.requires_high_value_ack && highValueAck
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-[#fc8019] hover:bg-[#e56f0f]'
                }`}
              >
                {busy
                  ? 'Placing…'
                  : preview.requires_high_value_ack
                    ? highValueAck
                      ? `Confirm ₹${preview.total}`
                      : `Review ₹${preview.total}`
                    : `Place Order · ₹${preview.total}`}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
