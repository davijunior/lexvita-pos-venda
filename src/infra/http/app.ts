import express, { type ErrorRequestHandler, type Express, type Request, type Response } from 'express';
import { z } from 'zod';
import { handleMessage, type HandleMessageDeps } from '../../application/handleMessage.js';
import { MAX_BODY_BYTES, SIGNATURE_TOLERANCE_MS } from '../../config.js';
import { normalizePhone } from '../../domain/pii.js';
import type { AuditLog, RateLimiter, ReplayGuard } from '../../domain/ports.js';
import { pseudonymize, verifySignature } from '../crypto.js';
import { logger } from '../logger.js';

export interface AppDeps {
  readonly webhookSecret: string;
  readonly auditPepper: string;
  readonly maxTextLength: number;
  readonly rateLimitPerMinute: number;
  readonly replay: ReplayGuard;
  readonly limiter: RateLimiter;
  readonly audit: AuditLog;
  readonly messageDeps: HandleMessageDeps;
  readonly now?: () => number;
}

const MESSAGE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

export function createApp(deps: AppDeps): Express {
  const now = deps.now ?? Date.now;
  const app = express();
  app.disable('x-powered-by');

  const payload = z
    .object({
      messageId: z.string().regex(MESSAGE_ID),
      from: z.string().regex(/^\+?\d{10,15}$/),
      text: z.string().min(1).max(deps.maxTextLength),
    })
    .strict();

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Corpo bruto (necessário para o HMAC) e com teto de tamanho, antes de qualquer outra coisa.
  app.post(
    '/webhook/whatsapp',
    express.raw({ type: () => true, limit: MAX_BODY_BYTES }),
    async (req: Request, res: Response) => {
      const raw: unknown = req.body;
      const rawBody = Buffer.isBuffer(raw) ? raw : Buffer.alloc(0);

      // 1. Autenticação: assinatura + janela de tempo. Resposta única para não servir de oráculo.
      const authentic = verifySignature({
        secret: deps.webhookSecret,
        timestamp: req.header('x-timestamp'),
        signature: req.header('x-signature'),
        rawBody,
        nowMs: now(),
        toleranceMs: SIGNATURE_TOLERANCE_MS,
      });
      if (!authentic) {
        await deps.audit.record({ event: 'webhook_rejected', detail: { reason: 'assinatura inválida ou expirada' } });
        res.status(401).json({ error: 'unauthorized' });
        return;
      }

      // 2. Formato estrito.
      let json: unknown;
      try {
        json = JSON.parse(rawBody.toString('utf8'));
      } catch {
        res.status(400).json({ error: 'invalid_payload' });
        return;
      }
      const parsed = payload.safeParse(json);
      if (!parsed.success) {
        await deps.audit.record({ event: 'webhook_rejected', detail: { reason: 'payload inválido' } });
        res.status(400).json({ error: 'invalid_payload' });
        return;
      }
      const { messageId, from, text } = parsed.data;
      const phone = normalizePhone(from);
      const phoneKey = pseudonymize(deps.auditPepper, phone);

      // 3. Repetição.
      if (!(await deps.replay.register(messageId))) {
        await deps.audit.record({ event: 'replay_rejected', phoneKey, messageId });
        res.status(409).json({ error: 'duplicate_message' });
        return;
      }

      // 4. Limite por telefone, antes de qualquer custo de modelo.
      const rate = await deps.limiter.hit(phoneKey);
      if (!rate.allowed) {
        if (rate.count === deps.rateLimitPerMinute + 1) {
          await deps.audit.record({ event: 'rate_limited', phoneKey, messageId });
        }
        res.status(429).json({ error: 'rate_limited' });
        return;
      }

      // 5. Fluxo da IA.
      const reply = await handleMessage(deps.messageDeps, { phone, phoneKey, messageId, text });
      res.json({ status: reply.action, reply: reply.text });
    },
  );

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status: unknown }).status) : 500;
    if (status === 413) {
      res.status(413).json({ error: 'payload_too_large' });
      return;
    }
    // Nunca devolve stack nem mensagem interna.
    logger.error('erro não tratado', { message: err instanceof Error ? err.message : 'desconhecido' });
    res.status(status >= 400 && status < 500 ? status : 500).json({ error: 'internal_error' });
  };
  app.use(onError);

  return app;
}
