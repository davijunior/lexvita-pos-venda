import { redactDeep } from '../domain/pii.js';

type Level = 'info' | 'warn' | 'error';

/** Todo log passa pela redação: CPF, senhas e chaves nunca chegam ao stdout. */
export function formatLog(level: Level, msg: string, fields: Record<string, unknown> = {}): string {
  return JSON.stringify(redactDeep({ level, msg, at: new Date().toISOString(), ...fields }));
}

export const logger = {
  info: (msg: string, fields?: Record<string, unknown>) => console.log(formatLog('info', msg, fields)),
  warn: (msg: string, fields?: Record<string, unknown>) => console.warn(formatLog('warn', msg, fields)),
  error: (msg: string, fields?: Record<string, unknown>) => console.error(formatLog('error', msg, fields)),
};
