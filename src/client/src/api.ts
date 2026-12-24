import type {
  AuditLogEntry,
  Cart,
  Dish,
  GroupOrder,
  Order,
  OrderPreview,
  PaymentMethod,
  Restaurant,
  SessionInfo,
  SimulatedInboxMessage,
  SimulationStatus,
  SuggestionsPayload,
  UserProfile,
  VerificationMeta,
} from './types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  code?: string;
  status: number;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (auth) {
    const token = getStoredToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const resp = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new ApiError(data.message || data.error || `Request failed (${resp.status})`, resp.status, data.error);
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{
      ok: boolean;
      engine: string;
      mcp_endpoint: string;
      high_value_threshold: number;
      dataset: { restaurants: number; dishes: number; closed_restaurants: number; flagged_injections: number };
    }>('/api/health', {}, false),

  signup: (body: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    diet: string;
    allergens: string[];
    city: string;
    address?: string;
    default_budget?: number;
  }) =>
    request<{ token: string; user: UserProfile; verification: VerificationMeta }>(
      '/api/auth/signup',
      { method: 'POST', body: JSON.stringify(body) },
      false
    ),

  login: (email: string, password: string) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false),

  verifyEmail: (code: string) =>
    request<{ user: UserProfile; message: string }>('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ code }) }),

  resendVerification: () =>
    request<{ verification?: VerificationMeta; already_verified?: boolean; message?: string }>(
      '/api/auth/resend-verification',
      { method: 'POST' }
    ),

  requestPhoneVerifyOtp: (phone: string) =>
    request<{ phone: string; verification: VerificationMeta }>('/api/auth/phone/request-otp', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),

  verifyPhoneOtp: (phone: string, code: string) =>
    request<{ user: UserProfile; message: string }>('/api/auth/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ phone, code }),
    }),

  requestLoginOtp: (phone: string) =>
    request<{ phone: string; existing_user: boolean; verification: VerificationMeta }>(
      '/api/auth/otp/request',
      { method: 'POST', body: JSON.stringify({ phone }) },
      false
    ),

  verifyLoginOtp: (phone: string, code: string, name?: string, city?: string) =>
    request<{ token: string; user: UserProfile; created: boolean }>(
      '/api/auth/otp/verify',
      { method: 'POST', body: JSON.stringify({ phone, code, name, city }) },
      false
    ),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string; verification?: VerificationMeta }>(
      '/api/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email }) },
      false
    ),

  resetPassword: (email: string, code: string, new_password: string) =>
    request<{ ok: boolean; sessions_revoked: number; message: string }>(
      '/api/auth/reset-password',
      { method: 'POST', body: JSON.stringify({ email, code, new_password }) },
      false
    ),

  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean; other_sessions_revoked: number; message: string }>(
      '/api/auth/change-password',
      { method: 'POST', body: JSON.stringify({ current_password, new_password }) }
    ),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  logoutAll: (keep_current = false) =>
    request<{ ok: boolean; revoked: number }>('/api/auth/logout-all', { method: 'POST', body: JSON.stringify({ keep_current }) }),

  me: () => request<{ user: UserProfile }>('/api/auth/me'),

  listSessions: () => request<{ sessions: SessionInfo[] }>('/api/auth/sessions'),

  revokeSession: (tokenId: string) =>
    request<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(tokenId)}`, { method: 'DELETE' }),

  auditLogs: () => request<{ logs: AuditLogEntry[] }>('/api/auth/audit-logs'),

  simulatedInbox: () =>
    request<{ simulated_mode: boolean; messages: SimulatedInboxMessage[] }>('/api/auth/simulated-inbox'),

  issueMcpToken: (label?: string) =>
    request<{ token: string; label: string; mcp_endpoint: string }>('/api/auth/mcp-token', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),

  updateProfile: (
    patch: Partial<
      Pick<UserProfile, 'name' | 'phone' | 'diet' | 'allergens' | 'city' | 'address' | 'lat' | 'lng' | 'default_budget'>
    >
  ) => request<{ user: UserProfile }>('/api/profile', { method: 'PATCH', body: JSON.stringify(patch) }),

  reverseGeocode: (lat: number, lng: number) =>
    request<{ lat: number; lng: number; address: string; display_name: string; city: string; source: string }>(
      `/api/geo/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
    ),

  searchAddress: (q: string) =>
    request<{ results: Array<{ address: string; lat: number; lng: number; city: string }> }>(
      `/api/geo/search?q=${encodeURIComponent(q)}`
    ),

  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== null) sp.set(k, String(v));
    }
    return request<{ count: number; restaurants: Restaurant[] }>(`/api/restaurants?${sp.toString()}`);
  },

  getMenu: (restaurantId: string, safeOnly = false) =>
    request<{ restaurant: Restaurant; dishes: Dish[]; total_dishes: number; safe_dishes: number }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?safe_only=${safeOnly}`
    ),

  getCart: () => request<Cart>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    request<Cart>('/api/cart/items', { method: 'POST', body: JSON.stringify({ dish_id, quantity, replace_cart }) }),

  updateCartQty: (dish_id: string, quantity: number) =>
    request<Cart>(`/api/cart/items/${encodeURIComponent(dish_id)}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }),

  removeFromCart: (dish_id: string) =>
    request<Cart>(`/api/cart/items/${encodeURIComponent(dish_id)}`, { method: 'DELETE' }),

  clearCart: () => request<Cart>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<OrderPreview>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (
    confirmation_id: string,
    confirm_high_value = false,
    group_code?: string,
    payment_method: PaymentMethod = 'UPI_SIM'
  ) =>
    request<Order>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value, group_code, payment_method }),
    }),

  listOrders: () => request<{ orders: Order[] }>('/api/orders'),

  cancelOrder: (id: string, reason?: string) =>
    request<Order>(`/api/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),

  advanceOrder: (id: string) =>
    request<Order>(`/api/orders/${encodeURIComponent(id)}/advance`, { method: 'POST' }),

  getSuggestions: () => request<SuggestionsPayload>('/api/suggestions'),

  createGroupOrder: (body: { title?: string; restaurant_id?: string; enforce_host_diet?: boolean }) =>
    request<GroupOrder>('/api/group-orders', { method: 'POST', body: JSON.stringify(body) }),

  getGroupOrder: (code: string) => request<GroupOrder>(`/api/group-orders/${encodeURIComponent(code)}`, {}, false),

  getGroupOrderMenu: (code: string) =>
    request<{ group: GroupOrder; menu?: { restaurant: Restaurant; dishes: Dish[] }; restaurants?: Restaurant[] }>(
      `/api/group-orders/${encodeURIComponent(code)}/menu`,
      {},
      false
    ),

  addGroupOrderItem: (code: string, participant_name: string, dish_id: string, quantity = 1) =>
    request<GroupOrder>(
      `/api/group-orders/${encodeURIComponent(code)}/items`,
      { method: 'POST', body: JSON.stringify({ participant_name, dish_id, quantity }) },
      false
    ),

  checkoutGroupOrder: (code: string) =>
    request<{ cart: Cart; preview: OrderPreview }>(`/api/group-orders/${encodeURIComponent(code)}/checkout`, { method: 'POST' }),

  transcribeVoice: (body: { audio_base64?: string; mime_type?: string; transcript?: string }) =>
    request<{ transcript: string; provider: string }>('/api/agent/voice', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export async function streamGenieChat(
  body: { message: string; conversation_id?: string },
  onEvent: (type: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal
): Promise<void> {
  const token = getStoredToken();
  const resp = await fetch('/api/agent/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const err = await resp.json().catch(() => ({ message: `Chat failed (${resp.status})` }));
    throw new Error(err.message || err.error || 'Chat request failed');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const lines = part.split('\n');
      let eventType = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (dataStr) {
        try {
          onEvent(eventType, JSON.parse(dataStr));
        } catch {
          // ignore malformed chunk
        }
      }
    }
  }
}

export function subscribeOrderStream(orderId: string, onOrder: (order: Order) => void): () => void {
  const token = getStoredToken();
  const url = `/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token || '')}`;
  const es = new EventSource(url);
  es.onmessage = (evt) => {
    try {
      onOrder(JSON.parse(evt.data));
    } catch {
      // ignore
    }
  };
  return () => es.close();
}

export function subscribeGroupStream(code: string, onGroup: (group: GroupOrder) => void): () => void {
  const es = new EventSource(`/api/group-orders/${encodeURIComponent(code)}/stream`);
  es.onmessage = (evt) => {
    try {
      onGroup(JSON.parse(evt.data));
    } catch {
      // ignore
    }
  };
  return () => es.close();
}
