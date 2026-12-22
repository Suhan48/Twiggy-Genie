import type { OrderDTO, OrderPreviewDTO } from '../commerce.js';

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  duration_ms: number;
  summary: string;
  result?: unknown;
  error?: string;
}

export interface ConversationState {
  last_restaurant_id?: string;
  last_restaurant_name?: string;
  last_dish_id?: string;
  last_dish_name?: string;
  last_candidates?: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    price: number;
    spice_level: number;
    eta_minutes: number;
  }>;
  pending_confirmation_id?: string;
  pending_total?: number;
  pending_requires_high_value_ack?: boolean;
  high_value_acknowledged_once?: boolean;
  awaiting_clarification?: boolean;
  last_order_id?: string;
  last_max_total?: number;
}

export interface AgentEvent {
  type: 'meta' | 'tool_call' | 'tool_result' | 'delta' | 'preview' | 'order_placed' | 'cart_updated' | 'done' | 'error';
  data: Record<string, unknown>;
}

export interface AgentRunResult {
  engine: string;
  reply: string;
  tool_calls: ToolTraceEntry[];
  preview: OrderPreviewDTO | null;
  order_placed: OrderDTO | null;
  cart_updated: boolean;
  asked_clarifying_question: boolean;
  state: ConversationState;
  latency_ms: number;
  estimated_cost_usd: number;
  input_tokens?: number;
  output_tokens?: number;
}

export type McpCallFn = (
  tool: string,
  args: Record<string, unknown>
) => Promise<{ ok: boolean; data: Record<string, unknown>; rawText: string; errorMessage?: string }>;
