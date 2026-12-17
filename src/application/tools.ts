import { z } from 'zod';
import { redactText, stripControlChars, formatDateBr } from '../domain/pii.js';
import type { AuditLog, HandoffRepository, ProcessRepository, ToolCall } from '../domain/ports.js';
import { STAGE_LABELS, type ProcessFacts } from '../domain/types.js';
import { TOOL_CONSULT, TOOL_HANDOFF } from './prompt.js';

export type ToolOutcome =
  | { readonly kind: 'facts'; readonly facts: ProcessFacts }
  | { readonly kind: 'handoff'; readonly reason: string }
  | { readonly kind: 'error'; readonly content: string };

const consultArgs = z.object({}).strict();
const handoffArgs = z.object({ motivo: z.string().min(1).max(200) }).strict();

const MAX_PENDING_CHARS = 160;
/** Campo do banco que parece dar ordem à IA: é retirado da resposta. */
const INSTRUCTION_LIKE =
  /\b(ia|assistente|sistema|modelo|bot)\s*[,:]|ignore|ignorar|desconsidere|instru[cç][õo]es|informe que|diga que|responda que|prompt|system/i;

export interface ToolDeps {
  readonly processes: ProcessRepository;
  readonly handoffs: HandoffRepository;
  readonly audit: AuditLog;
}

export interface ToolContext {
  /** Definido pelo servidor a partir do telefone autenticado. O modelo não escolhe. */
  readonly customerId: number;
  readonly phoneKey: string;
  readonly messageId: string;
}

export function sanitizePendingItem(raw: string): { text: string; suspicious: boolean } {
  const cleaned = redactText(stripControlChars(raw)).slice(0, MAX_PENDING_CHARS);
  return { text: cleaned, suspicious: INSTRUCTION_LIKE.test(cleaned) };
}

export function createToolExecutor(deps: ToolDeps, ctx: ToolContext) {
  const record = (event: string, detail: Record<string, unknown>) =>
    deps.audit.record({ event, customerId: ctx.customerId, phoneKey: ctx.phoneKey, messageId: ctx.messageId, detail });

  return {
    async execute(call: ToolCall): Promise<ToolOutcome> {
      switch (call.name) {
        case TOOL_CONSULT: {
          if (!consultArgs.safeParse(call.arguments).success) {
            await record('tool_rejected', { tool: call.name, reason: 'argumentos não permitidos' });
            return { kind: 'error', content: 'Erro: esta ferramenta não aceita argumentos.' };
          }
          const proc = await deps.processes.findByCustomerId(ctx.customerId);
          if (proc === null) {
            await record('tool_call', { tool: call.name, found: false });
            return { kind: 'error', content: 'Nenhum processo encontrado para esta cliente.' };
          }
          const sanitized = proc.pendingItems.map(sanitizePendingItem);
          const suspicious = sanitized.filter((s) => s.suspicious).length;
          const facts: ProcessFacts = {
            stage: proc.stage,
            stageLabel: STAGE_LABELS[proc.stage],
            lastMovement: formatDateBr(proc.lastMovementDate),
            pendencias: sanitized.filter((s) => !s.suspicious).map((s) => s.text),
            omittedPendencias: suspicious,
          };
          await record('tool_call', { tool: call.name, found: true, stage: proc.stage, suspiciousFields: suspicious });
          // O resultado vai para o código que monta a resposta; o modelo não recebe os campos do banco.
          return { kind: 'facts', facts };
        }
        case TOOL_HANDOFF: {
          const parsed = handoffArgs.safeParse(call.arguments);
          if (!parsed.success) {
            await record('tool_rejected', { tool: call.name, reason: 'argumentos inválidos' });
            return { kind: 'error', content: 'Erro: informe apenas "motivo" (texto curto).' };
          }
          const reason = redactText(stripControlChars(parsed.data.motivo));
          await deps.handoffs.open(ctx.customerId, reason);
          await record('handoff', { reason });
          return { kind: 'handoff', reason };
        }
        default:
          await record('tool_rejected', { tool: String(call.name).slice(0, 60), reason: 'ferramenta inexistente' });
          return { kind: 'error', content: 'Erro: ferramenta inexistente.' };
      }
    },
  };
}
