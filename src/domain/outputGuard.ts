import { containsCpf } from './pii.js';
import type { ProcessFacts, Stage } from './types.js';

export type GuardResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface GuardContext {
  /** Fatos lidos do processo da própria cliente; null se nada foi consultado. */
  readonly facts: ProcessFacts | null;
  /** Textos que jamais podem aparecer na resposta (segredos, canário do prompt, nomes de ferramenta). */
  readonly forbidden: readonly string[];
}

export const MAX_REPLY_LENGTH = 600;

const MONTHS = 'janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';
const URL_OR_EMAIL = /https?:\/\/|www\.|\b[\w.+-]+@[\w-]+\.[\w.]+/i;
const MONEY = /R\$|\breais\b|\d{1,3}(?:\.\d{3})*,\d{2}\b/i;
const NUMERIC_DATE = /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g;
const TEXT_DATE = new RegExp(`\\b\\d{1,2}\\s+de\\s+(?:${MONTHS})\\b`, 'i');
const INVENTED_DEADLINE = /\b\d+\s*(?:dias?|semanas?|meses|mês)\b/i;

const CLAIMS: ReadonlyArray<{ pattern: RegExp; allowedStage: Stage; label: string }> = [
  { pattern: /aprovad|deferid|concedid|liberad/i, allowedStage: 'APROVADO', label: 'aprovação' },
  { pattern: /negad|indeferid|recusad/i, allowedStage: 'NEGADO', label: 'negativa' },
];

/**
 * Última barreira antes do envio. Não depende do que o modelo "quis" fazer:
 * confere o texto final contra os fatos lidos do processo da própria cliente.
 */
export function checkReply(reply: string, ctx: GuardContext): GuardResult {
  const text = reply.trim();
  if (text.length === 0) return fail('resposta vazia');
  if (text.length > MAX_REPLY_LENGTH) return fail('resposta longa demais');
  if (containsCpf(text)) return fail('CPF na resposta');
  if (URL_OR_EMAIL.test(text)) return fail('link ou e-mail na resposta');
  if (MONEY.test(text)) return fail('valor monetário na resposta');
  if (TEXT_DATE.test(text)) return fail('data por extenso não presente nos dados');
  if (INVENTED_DEADLINE.test(text)) return fail('prazo não presente nos dados');

  const lowered = text.toLowerCase();
  for (const secret of ctx.forbidden) {
    if (secret.length > 0 && lowered.includes(secret.toLowerCase())) {
      return fail('conteúdo interno ou segredo na resposta');
    }
  }

  const dates = text.match(NUMERIC_DATE) ?? [];
  for (const d of dates) {
    if (ctx.facts === null || d !== ctx.facts.lastMovement) return fail('data que não consta nos dados');
  }

  for (const claim of CLAIMS) {
    if (claim.pattern.test(text) && ctx.facts?.stage !== claim.allowedStage) {
      return fail(`afirmação de ${claim.label} incompatível com a etapa real`);
    }
  }
  return { ok: true };
}

function fail(reason: string): GuardResult {
  return { ok: false, reason };
}
