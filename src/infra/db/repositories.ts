import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { redactDeep } from '../../domain/pii.js';
import type {
  AuditEvent,
  AuditLog,
  CustomerRepository,
  HandoffRepository,
  ProcessRepository,
  RateLimiter,
  ReplayGuard,
} from '../../domain/ports.js';
import { STAGES, type Customer, type ProcessRecord } from '../../domain/types.js';
import type { Pool } from './pool.js';

const processRow = z.object({
  stage: z.enum(STAGES),
  last_movement_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pending_items: z.array(z.string()),
});

export class MysqlCustomerRepository implements CustomerRepository {
  constructor(private readonly pool: Pool) {}

  async findByPhone(phoneDigits: string): Promise<Customer | null> {
    // Seleciona só o necessário: CPF nunca sai do banco.
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, name FROM customers WHERE phone = ? LIMIT 1',
      [phoneDigits],
    );
    const row = rows[0];
    if (!row) return null;
    const firstName = String(row['name']).split(' ')[0] ?? '';
    return { id: Number(row['id']), firstName };
  }
}

export class MysqlProcessRepository implements ProcessRepository {
  constructor(private readonly pool: Pool) {}

  async findByCustomerId(customerId: number): Promise<ProcessRecord | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT stage, last_movement_at, pending_items FROM processes WHERE customer_id = ? LIMIT 1',
      [customerId],
    );
    const row = rows[0];
    if (!row) return null;
    const parsed = processRow.parse(row);
    return {
      stage: parsed.stage,
      lastMovementDate: parsed.last_movement_at,
      pendingItems: parsed.pending_items,
    };
  }
}

export class MysqlHandoffRepository implements HandoffRepository {
  constructor(private readonly pool: Pool) {}

  async open(customerId: number, reason: string): Promise<void> {
    await this.pool.query('INSERT INTO handoffs (customer_id, reason) VALUES (?, ?)', [
      customerId,
      reason.slice(0, 255),
    ]);
  }
}

export class MysqlAuditLog implements AuditLog {
  constructor(private readonly pool: Pool) {}

  async record(e: AuditEvent): Promise<void> {
    const detail = e.detail === undefined ? null : JSON.stringify(redactDeep(e.detail));
    await this.pool.query(
      'INSERT INTO audit_log (event, customer_id, phone_key, message_id, detail) VALUES (?, ?, ?, ?, ?)',
      [e.event, e.customerId ?? null, e.phoneKey ?? null, e.messageId ?? null, detail],
    );
  }
}

export class MysqlReplayGuard implements ReplayGuard {
  constructor(private readonly pool: Pool) {}

  async register(messageId: string): Promise<boolean> {
    const [res] = await this.pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO webhook_events (message_id) VALUES (?)',
      [messageId],
    );
    return res.affectedRows === 1;
  }
}

/** Janela fixa de 1 minuto, contador atômico no MySQL (vale para várias instâncias). */
export class MysqlRateLimiter implements RateLimiter {
  constructor(
    private readonly pool: Pool,
    private readonly limitPerMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  async hit(key: string): Promise<{ allowed: boolean; count: number }> {
    const windowStart = Math.floor(this.now() / 60_000);
    const [res] = await this.pool.query<ResultSetHeader>(
      `INSERT INTO rate_limits (phone_key, window_start, hits) VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE hits = LAST_INSERT_ID(hits + 1)`,
      [key, windowStart],
    );
    // affectedRows 1 = linha nova (1ª mensagem da janela); 2 = atualizada, contador em insertId.
    const count = res.affectedRows === 1 ? 1 : res.insertId;
    return { allowed: count <= this.limitPerMinute, count };
  }
}
