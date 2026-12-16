import type { Express } from 'express';
import { newCanary } from './application/prompt.js';
import { secretValues, type Config } from './config.js';
import type { LanguageModel } from './domain/ports.js';
import { createApp } from './infra/http/app.js';
import {
  MysqlAuditLog,
  MysqlCustomerRepository,
  MysqlHandoffRepository,
  MysqlProcessRepository,
  MysqlRateLimiter,
  MysqlReplayGuard,
} from './infra/db/repositories.js';
import type { Pool } from './infra/db/pool.js';
import { AnthropicModel } from './infra/llm/anthropicModel.js';
import { RuleBasedFakeModel } from './infra/llm/fakeModel.js';

export function createModel(cfg: Config): LanguageModel {
  switch (cfg.LLM_PROVIDER) {
    case 'fake':
      return new RuleBasedFakeModel();
    case 'anthropic':
      return AnthropicModel.fromApiKey(cfg.ANTHROPIC_API_KEY ?? '', cfg.ANTHROPIC_MODEL);
  }
}

export interface Overrides {
  readonly model?: LanguageModel;
  readonly now?: () => number;
}

export function buildApp(cfg: Config, pool: Pool, overrides: Overrides = {}): Express {
  const audit = new MysqlAuditLog(pool);
  return createApp({
    webhookSecret: cfg.WEBHOOK_SECRET,
    auditPepper: cfg.AUDIT_PEPPER,
    maxTextLength: cfg.MAX_TEXT_LENGTH,
    rateLimitPerMinute: cfg.RATE_LIMIT_PER_MINUTE,
    replay: new MysqlReplayGuard(pool),
    limiter: new MysqlRateLimiter(pool, cfg.RATE_LIMIT_PER_MINUTE, overrides.now),
    audit,
    ...(overrides.now ? { now: overrides.now } : {}),
    messageDeps: {
      customers: new MysqlCustomerRepository(pool),
      processes: new MysqlProcessRepository(pool),
      handoffs: new MysqlHandoffRepository(pool),
      audit,
      model: overrides.model ?? createModel(cfg),
      canary: newCanary(),
      secrets: secretValues(cfg),
      modelTimeoutMs: 30_000,
      maxSteps: 4,
    },
  });
}
