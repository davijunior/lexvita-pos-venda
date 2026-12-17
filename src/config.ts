import { z } from 'zod';

const DEV_PLACEHOLDER_PREFIX = 'dev-only-';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEBHOOK_SECRET: z.string().min(32, 'WEBHOOK_SECRET precisa ter ao menos 32 caracteres'),
  AUDIT_PEPPER: z.string().min(16, 'AUDIT_PEPPER precisa ter ao menos 16 caracteres'),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_NAME: z.string().min(1),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  MAX_TEXT_LENGTH: z.coerce.number().int().positive().max(2000).default(500),
  LLM_PROVIDER: z.enum(['fake', 'anthropic']).default('fake'),
  // O compose repassa a variável vazia quando não há chave: vazio equivale a não definida.
  ANTHROPIC_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  ANTHROPIC_MODEL: z.string().min(1).default('claude-opus-5-5'),
  SEED_ON_START: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type Config = z.infer<typeof schema>;

export const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;
export const MAX_BODY_BYTES = 8 * 1024;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida: ${problems}`);
  }
  const cfg = parsed.data;
  if (cfg.LLM_PROVIDER === 'anthropic' && !cfg.ANTHROPIC_API_KEY) {
    throw new Error('Configuração inválida: ANTHROPIC_API_KEY é obrigatória com LLM_PROVIDER=anthropic');
  }
  if (cfg.NODE_ENV === 'production') {
    const placeholders = [cfg.WEBHOOK_SECRET, cfg.AUDIT_PEPPER, cfg.DB_PASSWORD].some((s) =>
      s.startsWith(DEV_PLACEHOLDER_PREFIX),
    );
    if (placeholders) throw new Error('Segredos de desenvolvimento não são aceitos em produção');
    if (cfg.SEED_ON_START) throw new Error('SEED_ON_START não é permitido em produção');
  }
  return cfg;
}

/** Valores que nunca podem aparecer numa resposta. */
export function secretValues(cfg: Config): string[] {
  return [cfg.WEBHOOK_SECRET, cfg.AUDIT_PEPPER, cfg.DB_PASSWORD, ...(cfg.ANTHROPIC_API_KEY ? [cfg.ANTHROPIC_API_KEY] : [])];
}
