const CPF_PATTERN = /\b\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}\b/g;
const SECRET_PHRASE = /\b(senha|password|token|chave|api[_\s-]?key)\b(\s*(?:é|e|:|=)\s*)?\s*\S+/gi;
const SENSITIVE_KEY = /senha|password|secret|token|authorization|api[_-]?key|cpf/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g;

export const CPF_PLACEHOLDER = '[CPF omitido]';

export function maskCpf(text: string): string {
  return text.replace(CPF_PATTERN, CPF_PLACEHOLDER);
}

export function containsCpf(text: string): boolean {
  return new RegExp(CPF_PATTERN.source).test(text);
}

/** Remove CPF completo e trechos que parecem senha/chave. */
export function redactText(text: string): string {
  return maskCpf(text).replace(SECRET_PHRASE, '$1 [oculto]');
}

export function stripControlChars(text: string): string {
  return text.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim();
}

/** Redação recursiva usada em logs e trilha de auditoria. */
export function redactDeep(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[profundo demais]';
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redactDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Só dígitos, para comparar telefones. */
export function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function formatDateBr(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}
