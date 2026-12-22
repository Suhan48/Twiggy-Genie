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
import { formatEtaRange, getDishPhoto } from '../foodPhotos';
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
    <aside className="flex flex-col h-full bg-white border-l border-[#e4ded2]">
      <div className="px-4 py-3.5 border-b border-[#e4ded2] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-[#efeae0] text-[#17211c] flex items-center justify-center">
            <ShoppingBag className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display font-semibold text-sm text-[#17211c]">Order Bag</h2>
            <p className="text-[11px] text-[#64695f]">
              {isEmpty ? 'Nothing selected' : `${cart.item_count} item(s) · ${formatEtaRange(cart.eta_minutes)}`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenGroupModal}
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#f7f5f0] border border-[#e4ded2] hover:border-[#17211c] text-[#17211c] transition cursor-pointer"
          title="Start a group order"
        >
          <Users className="w-3 h-3" /> Group
        </button>
      </div>

      <div className="flex-1 overflow-y-auto thin-scroll p-4 space-y-3.5">
        {isEmpty ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-3">
            <div className="w-28 h-28 rounded-2xl overflow-hidden border border-[#e4ded2]">
              <img
                src="/images/idli-vada.jpg"
                alt="Freshly plated South Indian breakfast"
                className="w-full h-full object-cover opacity-85"
              />
            </div>
            <div>
              <p className="font-display font-semibold text-base text-[#17211c]">Your bag is empty</p>
              <p className="text-xs text-[#64695f] mt-1 max-w-[210px]">
                Tell Genie what you feel like eating or add dishes from any kitchen.
              </p>
            </div>
          </div>
        ) : (
          <>
            {cart.restaurant && (
              <div className="pb-3 border-b border-[#efebe3]">
                <p className="font-display font-semibold text-sm text-[#17211c]">{cart.restaurant.name}</p>
                <p className="text-[11px] text-[#64695f] mt-0.5 inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {formatEtaRange(cart.eta_minutes)} · {cart.restaurant.distance_km} km
                </p>
              </div>
            )}

            <div className="space-y-3">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="flex items-center gap-2.5">
                  <img
                    src={getDishPhoto(item.name, cart.restaurant?.cuisine)}
                    alt={item.name}
                    className="w-12 h-12 rounded-xl object-cover shrink-0 border border-[#e4ded2]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2.5 h-2.5 rounded-xs border shrink-0 flex items-center justify-center ${
                          item.veg_type === 'veg' ? 'border-[#2b6a4b]' : item.veg_type === 'egg' ? 'border-amber-600' : 'border-rose-600'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            item.veg_type === 'veg' ? 'bg-[#2b6a4b]' : item.veg_type === 'egg' ? 'bg-amber-600' : 'bg-rose-600'
                          }`}
                        />
                      </span>
                      <p className="text-xs font-semibold text-[#17211c] truncate">{item.name}</p>
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-full border border-[#dfd9cc] bg-[#faf9f6] text-[#17211c] font-semibold">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                          aria-label={`Decrease ${item.name}`}
                          className="px-2 py-0.5 hover:bg-[#efeae0] rounded-l-full cursor-pointer"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <span className="px-1.5 text-[11px]">{item.quantity}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                          aria-label={`Increase ${item.name}`}
                          className="px-2 py-0.5 hover:bg-[#efeae0] rounded-r-full cursor-pointer"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>
                      <span className="text-xs font-bold text-[#17211c]">₹{item.line_total}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {cart.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] p-2.5"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                <span>{w}</span>
              </div>
            ))}

            {preview && (
              <div className="rounded-2xl bg-[#f7f5f0] border border-[#e4ded2] p-3.5 space-y-2 text-[11px]">
                <p className="font-semibold text-[#17211c]">Delivery address</p>
                <p className="text-[#5c635e]">{preview.delivery_address}</p>
                <div className="pt-1 space-y-1.5">
                  <p className="font-semibold text-[#17211c]">Payment method</p>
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
                        className={`px-2 py-1.5 rounded-lg text-[10.5px] font-semibold border cursor-pointer ${
                          paymentMethod === m
                            ? 'bg-[#17211c] text-white border-[#17211c]'
                            : 'bg-white text-[#26312c] border-[#dfd9cc]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {preview.requires_high_value_ack && (
                  <p className="font-semibold text-amber-800 pt-1">
                    {highValueAck
                      ? `Tap confirm to place your ₹${preview.total} order.`
                      : `Orders above ₹${preview.high_value_threshold} require one extra confirmation.`}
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
        <div className="border-t border-[#e4ded2] p-4 space-y-3 bg-[#faf9f6]">
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-[#5c635e]">
              <span>Subtotal</span>
              <span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-[#5c635e]">
              <span>Delivery</span>
              <span className={cart.delivery_fee === 0 ? 'text-[#2b6a4b] font-semibold' : ''}>
                {cart.delivery_fee === 0 ? 'Free' : `₹${cart.delivery_fee}`}
              </span>
            </div>
            <div className="flex justify-between text-[#5c635e]">
              <span>Taxes</span>
              <span>₹{cart.tax}</span>
            </div>
            <div className="flex justify-between font-display font-semibold text-base text-[#17211c] pt-2 border-t border-[#e4ded2]">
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
                className="p-2.5 rounded-full border border-[#dfd9cc] text-[#5c635e] hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer"
                aria-label="Clear bag"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckout}
                className="flex-1 bg-[#17211c] hover:bg-[#23322a] text-white text-xs font-semibold py-3 rounded-full transition cursor-pointer"
              >
                Review order
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => { setPreview(null); setHighValueAck(false); }}
                className="px-4 py-2.5 rounded-full border border-[#dfd9cc] text-xs font-semibold text-[#5c635e] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePlaceOrder}
                className={`flex-1 text-white text-xs font-semibold py-2.5 rounded-full transition cursor-pointer ${
                  preview.requires_high_value_ack && highValueAck
                    ? 'bg-amber-700 hover:bg-amber-800'
                    : 'bg-[#2b6a4b] hover:bg-[#22563c]'
                }`}
              >
                {busy
                  ? 'Placing…'
                  : preview.requires_high_value_ack
                    ? highValueAck
                      ? `Confirm ₹${preview.total}`
                      : `Review ₹${preview.total}`
                    : `Place order · ₹${preview.total}`}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
