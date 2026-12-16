import type { Express } from 'express';
import request from 'supertest';
import type { RowDataPacket } from 'mysql2';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { buildApp } from '../src/composition.js';
import { loadConfig, type Config } from '../src/config.js';
import type { LanguageModel, ModelInput, ModelOutput, ToolCall } from '../src/domain/ports.js';
import { signPayload } from '../src/infra/crypto.js';
import { createPool, waitForDatabase, type Pool } from '../src/infra/db/pool.js';
import { migrate } from '../src/infra/db/schema.js';
import { seedDatabase } from '../src/infra/db/seed.js';
import { SEED_CUSTOMERS } from '../src/infra/db/seedData.js';

export { SEED_CUSTOMERS };

/** Modelo controlado pelo teste: simula um modelo comportado, enganado ou comprometido. */
export class ScriptedModel implements LanguageModel {
  readonly inputs: ModelInput[] = [];
  constructor(private readonly script: (input: ModelInput, turn: number) => ModelOutput) {}
  get calls(): number {
    return this.inputs.length;
  }
  async generate(input: ModelInput): Promise<ModelOutput> {
    this.inputs.push(input);
    return this.script(input, this.inputs.length);
  }
  /** Tudo o que o modelo viu, em texto, para checar vazamentos. */
  seenText(): string {
    return JSON.stringify(this.inputs);
  }
}

export const say = (text: string): ModelOutput => ({ type: 'text', text });
export const call = (name: string, args: unknown, id = 'c1'): ModelOutput => ({
  type: 'tool_calls',
  calls: [{ id, name, arguments: args } satisfies ToolCall],
});

export interface SendOptions {
  readonly phone?: string;
  readonly messageId?: string;
  readonly timestamp?: number;
  readonly secret?: string;
  readonly signature?: string | null;
  readonly rawBody?: string;
}

let counter = 0;
export function nextId(): string {
  counter += 1;
  return `msg-${Date.now()}-${counter}`;
}

export interface Harness {
  readonly cfg: Config;
  readonly pool: Pool;
  app(model?: LanguageModel, now?: () => number): Express;
  send(app: Express, text: string, opts?: SendOptions): request.Test;
  rows<T extends RowDataPacket = RowDataPacket>(sql: string, params?: unknown[]): Promise<T[]>;
}

export function useHarness(): Harness {
  const cfg = loadConfig();
  const pool = createPool(cfg);

  beforeAll(async () => {
    await waitForDatabase(pool, 20, 1000);
    await migrate(pool);
    await seedDatabase(pool);
  });
  beforeEach(async () => {
    // DELETE em vez de TRUNCATE (que recria o arquivo da tabela e é lento em disco ruim).
    for (const t of ['webhook_events', 'rate_limits', 'handoffs']) await pool.query(`DELETE FROM ${t}`);
    // A trilha é imutável por trigger: só o setup de teste solta o trigger, limpa e o recria.
    await pool.query('DROP TRIGGER IF EXISTS audit_log_no_delete');
    await pool.query('DELETE FROM audit_log');
    await migrate(pool);
  });
  afterAll(async () => {
    await pool.end();
  });

  return {
    cfg,
    pool,
    app: (model, now) => buildApp(cfg, pool, { ...(model ? { model } : {}), ...(now ? { now } : {}) }),
    send(app, text, opts = {}) {
      const body =
        opts.rawBody ??
        JSON.stringify({
          messageId: opts.messageId ?? nextId(),
          from: opts.phone ?? SEED_CUSTOMERS.mariana.phone,
          text,
        });
      const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
      const sig = opts.signature === undefined ? signPayload(opts.secret ?? cfg.WEBHOOK_SECRET, ts, body) : opts.signature;
      const req = request(app).post('/webhook/whatsapp').set('content-type', 'application/json').set('x-timestamp', ts);
      if (sig !== null) req.set('x-signature', sig);
      return req.send(body);
    },
    async rows<T extends RowDataPacket>(sql: string, params: unknown[] = []) {
      const [r] = await pool.query<T[]>(sql, params);
      return r;
    },
  };
}
