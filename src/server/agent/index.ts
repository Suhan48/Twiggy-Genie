import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getDb } from '../db.js';
import type { UserProfile } from '../auth.js';
import { getSmartSuggestions, getUserOrderMemory } from '../commerce.js';
import { fetchLiveCityWeather } from '../delivery.js';
import { createTwiggyMcpServer } from '../mcp.js';
import { detectLlmConfig, getCandidateLlmConfigs, runLlmAgent } from './llm.js';
import { runDeterministicPlanner } from './planner.js';
import type { AgentEvent, AgentRunResult, ConversationState, McpCallFn, ToolTraceEntry } from './types.js';

export function getActiveEngineLabel(): string {
  const llm = detectLlmConfig();
  return llm ? `${llm.label}:${llm.model}` : 'deterministic-planner';
}

function loadOrCreateConversation(userId: string, conversationId?: string): {
  id: string;
  state: ConversationState;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
} {
  const db = getDb();
  if (conversationId) {
    const row = db
      .prepare('SELECT id, user_id, state_json FROM chat_conversations WHERE id = ?')
      .get(conversationId) as { id: string; user_id: string; state_json: string } | undefined;
    if (row && row.user_id === userId) {
      const msgs = db
        .prepare(
          `SELECT role, content FROM (
             SELECT role, content, created_at, rowid
             FROM chat_messages
             WHERE conversation_id = ? AND role IN ('user','assistant')
             ORDER BY created_at DESC, rowid DESC
             LIMIT 20
           ) ORDER BY created_at ASC, rowid ASC`
        )
        .all(row.id) as unknown as Array<{ role: 'user' | 'assistant'; content: string }>;
      return {
        id: row.id,
        state: JSON.parse(row.state_json || '{}'),
        history: msgs,
      };
    }
  }
  const id = `conv_${crypto.randomBytes(6).toString('hex')}`;
  db.prepare('INSERT INTO chat_conversations (id, user_id, title, state_json) VALUES (?, ?, ?, ?)').run(
    id,
    userId,
    'Genie order',
    '{}'
  );
  return { id, state: {}, history: [] };
}

export function getConversationMessages(userId: string, conversationId: string) {
  const db = getDb();
  const conv = db
    .prepare('SELECT id, user_id, title, state_json FROM chat_conversations WHERE id = ?')
    .get(conversationId) as { id: string; user_id: string; title: string; state_json: string } | undefined;
  if (!conv || conv.user_id !== userId) return null;
  const msgs = db
    .prepare('SELECT id, role, content, meta_json, created_at FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(conv.id) as unknown as Array<{
    id: string;
    role: string;
    content: string;
    meta_json: string;
    created_at: string;
  }>;
  return {
    id: conv.id,
    title: conv.title,
    messages: msgs.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      meta: JSON.parse(m.meta_json || '{}'),
      created_at: m.created_at,
    })),
  };
}

/**
 * Connects Genie Agent to our live Streamable HTTP /mcp endpoint using the official MCP Client SDK
 * and the user's own Bearer token — proving identical tools, auth isolation, and server guardrails.
 */
export async function runGenieAgent(params: {
  user: UserProfile;
  bearerToken: string;
  mcpBaseUrl: string;
  message: string;
  conversationId?: string;
  emit?: (event: AgentEvent) => void;
}): Promise<AgentRunResult & { conversation_id: string }> {
  const conv = loadOrCreateConversation(params.user.id, params.conversationId);
  const db = getDb();

  // Persist user message
  db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content, meta_json) VALUES (?, ?, ?, ?, ?)').run(
    `msg_${crypto.randomBytes(6).toString('hex')}`,
    conv.id,
    'user',
    params.message,
    '{}'
  );

  const client = new Client({ name: 'twiggy-genie-web-agent', version: '1.0.0' }, { capabilities: {} });
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  let closeTransport: () => Promise<void>;

  if (isServerless) {
    // On Vercel serverless, link directly to the identical MCP server in-process to avoid loopback deadlocks.
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpServer = createTwiggyMcpServer(params.user);
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);
    closeTransport = async () => {
      await clientTransport.close().catch(() => {});
      await serverTransport.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    };
  } else {
    const transport = new StreamableHTTPClientTransport(new URL(`${params.mcpBaseUrl.replace(/\/$/, '')}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${params.bearerToken}`,
        },
      },
    });
    await client.connect(transport);
    closeTransport = async () => {
      await transport.close().catch(() => {});
    };
  }

  const callMcp: McpCallFn = async (tool, args) => {
    try {
      const result = await client.callTool({ name: tool, arguments: args });
      const textContent = Array.isArray(result.content)
        ? result.content
            .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
            .map((c) => c.text)
            .join('\n')
        : '';
      if (result.isError) {
        let errMsg = textContent || 'Tool error';
        try {
          const parsed = JSON.parse(textContent);
          errMsg = parsed?.error?.message || errMsg;
        } catch {
          // keep text
        }
        return { ok: false, data: { error: errMsg }, rawText: textContent, errorMessage: errMsg };
      }
      const structured =
        (result.structuredContent as Record<string, unknown> | undefined) ||
        safeParseJson(textContent) ||
        {};
      return { ok: true, data: structured, rawText: textContent };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MCP transport error';
      return { ok: false, data: { error: msg }, rawText: msg, errorMessage: msg };
    }
  };

  let runResult: AgentRunResult | undefined;
  try {
    const llmCandidates = getCandidateLlmConfigs();
    const firstLlm = llmCandidates[0];
    params.emit?.({
      type: 'meta',
      data: {
        conversation_id: conv.id,
        engine: firstLlm ? `${firstLlm.label}:${firstLlm.model}` : 'deterministic-planner',
      },
    });

    const onToolCall = (entry: { tool: string; args: Record<string, unknown> }) => {
      params.emit?.({ type: 'tool_call', data: entry });
    };
    const onToolResult = (entry: ToolTraceEntry) => {
      params.emit?.({ type: 'tool_result', data: entry as unknown as Record<string, unknown> });
    };

    if (llmCandidates.length > 0) {
      const [listed, liveWeather] = await Promise.all([
        client.listTools(),
        fetchLiveCityWeather(params.user.city).catch(() => null),
      ]);
      const usual = getUserOrderMemory(params.user).slice(0, 2);
      const baseSug = getSmartSuggestions(params.user);
      const contextHint = {
        meal_slot: baseSug.meal_slot,
        time_of_day: baseSug.time_of_day,
        weather: liveWeather || baseSug.weather,
        usual,
      };
      const toolDefs = listed.tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: (t.inputSchema || { type: 'object', properties: {} }) as Record<string, unknown>,
      }));
      const errors: string[] = [];
      for (const llm of llmCandidates) {
        try {
          runResult = await runLlmAgent({
            llm,
            user: params.user,
            message: params.message,
            history: conv.history,
            state: conv.state,
            tools: toolDefs,
            callMcp,
            onToolCall,
            onToolResult,
            contextHint,
          });
          break;
        } catch (llmErr) {
          const msg = llmErr instanceof Error ? llmErr.message : String(llmErr);
          console.warn(`[agent] ${llm.label}:${llm.model} failed: ${msg}`);
          errors.push(`${llm.label}:${llm.model} -> ${msg.slice(0, 80)}`);
        }
      }
      if (!runResult) {
        runResult = await runDeterministicPlanner({
          user: params.user,
          message: params.message,
          state: conv.state,
          callMcp,
          onToolCall,
          onToolResult,
        });
        runResult.engine = `deterministic-planner (fallback: ${errors.join('; ').slice(0, 120) || 'llm error'})`;
      }
    } else {
      runResult = await runDeterministicPlanner({
        user: params.user,
        message: params.message,
        state: conv.state,
        callMcp,
        onToolCall,
        onToolResult,
      });
    }
  } finally {
    await client.close().catch(() => {});
    await closeTransport();
  }

  // Persist assistant message & updated state
  const assistantMeta = {
    engine: runResult.engine,
    tool_calls: runResult.tool_calls,
    candidates: runResult.candidates,
    preview: runResult.preview,
    order_placed: runResult.order_placed,
    latency_ms: runResult.latency_ms,
    estimated_cost_usd: runResult.estimated_cost_usd,
  };
  db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content, meta_json) VALUES (?, ?, ?, ?, ?)').run(
    `msg_${crypto.randomBytes(6).toString('hex')}`,
    conv.id,
    'assistant',
    runResult.reply,
    JSON.stringify(assistantMeta)
  );
  db.prepare(
    "UPDATE chat_conversations SET state_json = ?, updated_at = datetime('now'), title = CASE WHEN title = 'Genie order' THEN ? ELSE title END WHERE id = ?"
  ).run(JSON.stringify(runResult.state), params.message.slice(0, 48), conv.id);

  // Stream text chunks smoothly if emit is provided
  if (params.emit) {
    if (runResult.cart_updated) {
      params.emit({ type: 'cart_updated', data: {} });
    }
    const tokens = runResult.reply.match(/\S+\s*/g) || [runResult.reply];
    for (const chunk of tokens) {
      params.emit({ type: 'delta', data: { text: chunk } });
    }
    if (runResult.candidates && runResult.candidates.length > 0) {
      params.emit({ type: 'candidates', data: { items: runResult.candidates } });
    }
    if (runResult.preview) {
      params.emit({ type: 'preview', data: runResult.preview as unknown as Record<string, unknown> });
    }
    if (runResult.order_placed) {
      params.emit({ type: 'order_placed', data: runResult.order_placed as unknown as Record<string, unknown> });
    }
    params.emit({
      type: 'done',
      data: {
        conversation_id: conv.id,
        engine: runResult.engine,
        latency_ms: runResult.latency_ms,
        tool_call_count: runResult.tool_calls.length,
        estimated_cost_usd: runResult.estimated_cost_usd,
      },
    });
  }

  return {
    ...runResult,
    conversation_id: conv.id,
  };
}

function safeParseJson(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
