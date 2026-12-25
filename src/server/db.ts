import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type SqlJsDatabaseInstance, type SqlJsStatic, type SqlValue } from 'sql.js';
import { CONFIG, PROJECT_ROOT } from './config.js';

export interface RunResult {
  changes: number;
}

export interface PreparedStatement {
  run(...params: unknown[]): RunResult;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface Db {
  exec(sql: string): void;
  prepare(sql: string): PreparedStatement;
  close(): void;
}

function normalizeParams(rawParams: unknown[]): SqlValue[] {
  const flat =
    rawParams.length === 1 && Array.isArray(rawParams[0]) ? rawParams[0] : rawParams;
  return flat.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'bigint') return Number(v);
    if (typeof v === 'number' || typeof v === 'string' || v instanceof Uint8Array) return v;
    return String(v);
  });
}

const MUTATION_RE = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|VACUUM|REINDEX|PRAGMA)\b/i;
const TX_BEGIN_RE = /^\s*BEGIN\b/i;
const TX_COMMIT_RE = /^\s*(COMMIT|END)\b/i;
const TX_ROLLBACK_RE = /^\s*ROLLBACK\b/i;

class SqlJsAdapter implements Db {
  private inTransaction = false;
  private closed = false;

  constructor(
    private readonly raw: SqlJsDatabaseInstance,
    private readonly dbPath: string
  ) {}

  private persist(): void {
    if (this.closed || this.dbPath === ':memory:' || this.inTransaction) return;
    try {
      const dir = path.dirname(this.dbPath);
      fs.mkdirSync(dir, { recursive: true });
      const data = this.raw.export();
      const tmpPath = `${this.dbPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, Buffer.from(data));
      fs.renameSync(tmpPath, this.dbPath);
    } catch (err) {
      // Fallback direct write if rename fails on restricted mounts
      try {
        fs.writeFileSync(this.dbPath, Buffer.from(this.raw.export()));
      } catch {
        console.error('[db persist error]', err);
      }
    }
  }

  exec(sql: string): void {
    const trimmed = sql.trim();
    if (!trimmed) return;
    // Ignore WAL pragma on in-memory WASM SQLite
    if (/^\s*PRAGMA\s+journal_mode\b/i.test(trimmed)) return;

    if (TX_BEGIN_RE.test(trimmed) && !trimmed.includes(';')) {
      this.raw.exec(trimmed);
      this.inTransaction = true;
      return;
    }
    if (TX_COMMIT_RE.test(trimmed) && !trimmed.includes(';')) {
      this.raw.exec(trimmed);
      this.inTransaction = false;
      this.persist();
      return;
    }
    if (TX_ROLLBACK_RE.test(trimmed) && !trimmed.includes(';')) {
      this.raw.exec(trimmed);
      this.inTransaction = false;
      return;
    }

    this.raw.exec(sql);
    if (MUTATION_RE.test(trimmed)) {
      this.persist();
    }
  }

  prepare(sql: string): PreparedStatement {
    const isMutating = MUTATION_RE.test(sql);
    const self = this;
    return {
      run(...rawParams: unknown[]): RunResult {
        const params = normalizeParams(rawParams);
        const stmt = self.raw.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(params);
          stmt.step();
        } finally {
          stmt.free();
        }
        const changes = self.raw.getRowsModified();
        if (isMutating) {
          self.persist();
        }
        return { changes };
      },
      get(...rawParams: unknown[]): unknown {
        const params = normalizeParams(rawParams);
        const stmt = self.raw.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(params);
          if (!stmt.step()) return undefined;
          return stmt.getAsObject();
        } finally {
          stmt.free();
        }
      },
      all(...rawParams: unknown[]): unknown[] {
        const params = normalizeParams(rawParams);
        const stmt = self.raw.prepare(sql);
        const rows: unknown[] = [];
        try {
          if (params.length > 0) stmt.bind(params);
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
    };
  }

  close(): void {
    if (this.closed) return;
    if (!this.inTransaction) {
      this.persist();
    }
    this.closed = true;
    this.raw.close();
  }
}

let _sqlModulePromise: Promise<SqlJsStatic> | null = null;
let _db: Db | null = null;

function resolveWasmPath(): string | undefined {
  const candidates = [
    path.join(PROJECT_ROOT, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

async function loadSqlJs(): Promise<SqlJsStatic> {
  if (!_sqlModulePromise) {
    const wasmPath = resolveWasmPath();
    const config = wasmPath
      ? { wasmBinary: fs.readFileSync(wasmPath) }
      : {};
    _sqlModulePromise = initSqlJs(config);
  }
  return _sqlModulePromise;
}

export async function initDb(): Promise<Db> {
  if (_db) return _db;
  const SQL = await loadSqlJs();
  const dbPath = CONFIG.DATABASE_PATH;
  let initialData: Uint8Array | undefined;
  if (dbPath !== ':memory:' && fs.existsSync(dbPath)) {
    initialData = fs.readFileSync(dbPath);
  } else if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const raw = new SQL.Database(initialData);
  const db = new SqlJsAdapter(raw, dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  _db = db;
  return _db;
}

export function getDb(): Db {
  if (!_db) {
    throw new Error('Database not initialized. Call `await initDb()` before accessing getDb().');
  }
  return _db;
}

export async function resetDbForTests(dbPath: string): Promise<Db> {
  if (_db) {
    try {
      _db.close();
    } catch {
      // ignore
    }
    _db = null;
  }
  const SQL = await loadSqlJs();
  let initialData: Uint8Array | undefined;
  if (dbPath !== ':memory:') {
    if (fs.existsSync(dbPath)) {
      initialData = fs.readFileSync(dbPath);
    } else {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
  }
  const raw = new SQL.Database(initialData);
  const db = new SqlJsAdapter(raw, dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  _db = db;
  return _db;
}

function addColumnIfMissing(db: Db, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initSchema(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      phone TEXT UNIQUE,
      password_hash TEXT,
      name TEXT NOT NULL,
      diet TEXT NOT NULL DEFAULT 'veg' CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
      allergens TEXT NOT NULL DEFAULT '[]',
      city TEXT NOT NULL DEFAULT 'Bengaluru',
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      default_budget INTEGER NOT NULL DEFAULT 500,
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_verified_at TEXT,
      phone_verified INTEGER NOT NULL DEFAULT 0,
      phone_verified_at TEXT,
      is_eval_user INTEGER NOT NULL DEFAULT 0,
      is_demo_user INTEGER NOT NULL DEFAULT 0,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      password_updated_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auth_tokens (
      token_hash TEXT PRIMARY KEY,
      token_id TEXT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'session',
      scope TEXT NOT NULL DEFAULT 'session',
      user_agent TEXT,
      ip_address TEXT,
      last_used_at TEXT,
      revoked_at TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);

    CREATE TABLE IF NOT EXISTS verification_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      target TEXT NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
      purpose TEXT NOT NULL CHECK (purpose IN ('email_verify', 'phone_verify', 'phone_login', 'password_reset', 'high_value_2fa')),
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_verif_target ON verification_codes(target, purpose);

    CREATE TABLE IF NOT EXISTS simulated_inbox (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      target TEXT NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
      purpose TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      code_preview TEXT,
      delivered_mode TEXT NOT NULL DEFAULT 'SIMULATED',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sim_inbox_target ON simulated_inbox(target);
    CREATE INDEX IF NOT EXISTS idx_sim_inbox_user ON simulated_inbox(user_id);

    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warn', 'critical')),
      ip_address TEXT,
      user_agent TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_user ON security_audit_logs(user_id);

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL,
      raw_description TEXT NOT NULL,
      injection_detected INTEGER NOT NULL DEFAULT 0,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL,
      is_open INTEGER NOT NULL DEFAULT 1,
      price_band INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
    CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
      jain_friendly INTEGER NOT NULL DEFAULT 0,
      spice_level INTEGER NOT NULL DEFAULT 1,
      allergens TEXT NOT NULL DEFAULT '[]',
      price INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
    CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes(price);
    CREATE INDEX IF NOT EXISTS idx_dishes_veg ON dishes(veg_type);

    CREATE TABLE IF NOT EXISTS cart_items (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, dish_id)
    );

    CREATE TABLE IF NOT EXISTS order_confirmations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
      cart_hash TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      tax INTEGER NOT NULL,
      total INTEGER NOT NULL,
      delivery_address TEXT NOT NULL,
      eta_minutes INTEGER NOT NULL,
      requires_high_value_ack INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_confirmations_user ON order_confirmations(user_id);

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
      restaurant_name TEXT NOT NULL,
      confirmation_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      tax INTEGER NOT NULL,
      total INTEGER NOT NULL,
      delivery_address TEXT NOT NULL,
      eta_minutes INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'UPI_SIM',
      payment_status TEXT NOT NULL DEFAULT 'PAID_SIM',
      payment_ref TEXT,
      items_json TEXT NOT NULL,
      status_history_json TEXT NOT NULL,
      group_code TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New order',
      state_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON chat_messages(conversation_id);

    CREATE TABLE IF NOT EXISTS group_orders (
      code TEXT PRIMARY KEY,
      host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      restaurant_id TEXT REFERENCES restaurants(id),
      city TEXT NOT NULL,
      diet_lock TEXT NOT NULL DEFAULT 'veg',
      allergens_lock TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ORDERED', 'CLOSED')),
      order_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS group_order_items (
      id TEXT PRIMARY KEY,
      group_code TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
      participant_name TEXT NOT NULL,
      dish_id TEXT NOT NULL REFERENCES dishes(id),
      dish_name TEXT NOT NULL,
      unit_price INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_group_items_code ON group_order_items(group_code);
  `);

  // Idempotent migrations for pre-existing local SQLite files
  addColumnIfMissing(db, 'users', 'phone', 'TEXT');
  addColumnIfMissing(db, 'users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'email_verified_at', 'TEXT');
  addColumnIfMissing(db, 'users', 'phone_verified', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'phone_verified_at', 'TEXT');
  addColumnIfMissing(db, 'users', 'is_demo_user', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'failed_login_attempts', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'locked_until', 'TEXT');
  addColumnIfMissing(db, 'users', 'password_updated_at', 'TEXT');

  addColumnIfMissing(db, 'auth_tokens', 'token_id', 'TEXT');
  addColumnIfMissing(db, 'auth_tokens', 'scope', "TEXT NOT NULL DEFAULT 'session'");
  addColumnIfMissing(db, 'auth_tokens', 'user_agent', 'TEXT');
  addColumnIfMissing(db, 'auth_tokens', 'ip_address', 'TEXT');
  addColumnIfMissing(db, 'auth_tokens', 'last_used_at', 'TEXT');
  addColumnIfMissing(db, 'auth_tokens', 'revoked_at', 'TEXT');

  addColumnIfMissing(db, 'orders', 'payment_method', "TEXT NOT NULL DEFAULT 'UPI_SIM'");
  addColumnIfMissing(db, 'orders', 'payment_status', "TEXT NOT NULL DEFAULT 'PAID_SIM'");
  addColumnIfMissing(db, 'orders', 'payment_ref', 'TEXT');

  // Ensure existing phone values have a unique partial index (safe for SQLite migrations)
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique ON users(phone) WHERE phone IS NOT NULL;');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_tokens_id ON auth_tokens(token_id) WHERE token_id IS NOT NULL;');
}
