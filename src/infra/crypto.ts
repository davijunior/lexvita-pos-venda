import { createHmac, timingSafeEqual } from 'node:crypto';

export function signPayload(secret: string, timestamp: string, rawBody: Buffer | string): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
  return `sha256=${mac}`;
}

export function verifySignature(params: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: Buffer;
  nowMs: number;
  toleranceMs: number;
}): boolean {
  const { secret, timestamp, signature, rawBody, nowMs, toleranceMs } = params;
  if (!timestamp || !signature || !/^\d{9,13}$/.test(timestamp)) return false;
  const tsMs = Number(timestamp) * 1000;
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > toleranceMs) return false;
  const expected = Buffer.from(signPayload(secret, timestamp, rawBody));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Identificador pseudonimizado do telefone para auditoria e limite de taxa. */
export function pseudonymize(pepper: string, value: string): string {
  return createHmac('sha256', pepper).update(value).digest('hex');
}
