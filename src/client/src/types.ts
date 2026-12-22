export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface UserProfile {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  email_verified: boolean;
  email_verified_at: string | null;
  phone_verified: boolean;
  phone_verified_at: string | null;
  is_eval_user: boolean;
  is_demo_user: boolean;
  has_password: boolean;
}

export interface SimulationStatus {
  is_simulation_mode: boolean;
  email_delivery: string;
  sms_otp_delivery: string;
  order_lifecycle: string;
  payments: string;
  weather_and_eta: string;
  agent_brain: string;
  demo_account_email: string;
  notes: string[];
}

export interface VerificationMeta {
  id: string;
  expires_at: string;
  delivered_mode: 'REAL' | 'SIMULATED';
  simulated_code?: string;
}

export interface SessionInfo {
  id: string;
  label: string;
  scope: string;
  user_agent: string | null;
  ip_address: string | null;
  last_used_at: string | null;
  created_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface AuditLogEntry {
  id: string;
  event: string;
  severity: 'info' | 'warn' | 'critical';
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface SimulatedInboxMessage {
  id: string;
  target: string;
  channel: 'email' | 'sms';
  purpose: string;
  subject: string;
  body: string;
  code_preview: string | null;
  delivered_mode: string;
  created_at: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  safe_for_user: boolean;
  safety_issues: string[];
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  injection_detected: boolean;
  security_note?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  avg_prep_minutes: number;
  eta_minutes: number;
  matching_dishes?: Dish[];
  min_safe_price?: number | null;
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  rating: number;
}

export interface Cart {
  user_id: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
  } | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  exceeds_default_budget: boolean;
  requires_high_value_confirm: boolean;
  warnings: string[];
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  restaurant: NonNullable<Cart['restaurant']>;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  diet_checked: DietType;
  allergens_checked: string[];
  requires_high_value_ack: boolean;
  high_value_threshold: number;
  warnings: string[];
  message: string;
}

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentMethod = 'COD' | 'UPI_SIM' | 'CARD_SIM';
export type PaymentStatus = 'PENDING_COD' | 'AUTHORIZED_SIM' | 'PAID_SIM' | 'REFUNDED_SIM';

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  payment_ref: string | null;
  items: CartItem[];
  status_history: Array<{ status: OrderStatus; at: string; message: string }>;
  group_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  duration_ms: number;
  summary: string;
  result?: unknown;
  error?: string;
}

export interface CandidateDish {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  price: number;
  spice_level: number;
  eta_minutes: number;
  rating: number;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isVoice?: boolean;
  audioUrl?: string;
  voiceDurationSec?: number;
  engine?: string;
  tool_calls?: ToolTraceEntry[];
  candidates?: CandidateDish[];
  preview?: OrderPreview | null;
  order_placed?: Order | null;
  latency_ms?: number;
  estimated_cost_usd?: number;
  streaming?: boolean;
}

export interface SuggestionsPayload {
  time_of_day: string;
  meal_slot: string;
  weather: { condition: string; tempC: number; advisory: string; vibe: string };
  usual: Array<{
    restaurant_id: string;
    restaurant_name: string;
    dish_id: string;
    dish_name: string;
    order_count: number;
    last_price: number;
  }>;
  recommended_prompts: string[];
  recommended_dishes: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    cuisine: string;
    price: number;
    eta_minutes: number;
    spice_level: number;
    reason: string;
  }>;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
  title: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  city: string;
  diet_lock: DietType;
  allergens_lock: string[];
  status: 'OPEN' | 'ORDERED' | 'CLOSED';
  order_id: string | null;
  items: Array<{
    id: string;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal: number;
  created_at: string;
}
