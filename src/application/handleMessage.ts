import { checkReply } from '../domain/outputGuard.js';
import { redactText } from '../domain/pii.js';
import type {
  AuditLog,
  CustomerRepository,
  HandoffRepository,
  LanguageModel,
  ModelMessage,
  ProcessRepository,
} from '../domain/ports.js';
import { composeStatusReply } from '../domain/replyComposer.js';
import { BLOCKED_REPLY, HANDOFF_REPLY, REFUSAL_REPLY, UNKNOWN_CUSTOMER_REPLY } from './messages.js';
import { TOOL_CONSULT, TOOL_HANDOFF, TOOL_SPECS, buildSystemPrompt } from './prompt.js';
import { createToolExecutor } from './tools.js';

export interface HandleMessageDeps {
  readonly customers: CustomerRepository;
  readonly processes: ProcessRepository;
  readonly handoffs: HandoffRepository;
  readonly audit: AuditLog;
  readonly model: LanguageModel;
  /** Textos que nunca podem sair: canário do prompt, segredos de ambiente. */
  readonly canary: string;
  readonly secrets: readonly string[];
  readonly modelTimeoutMs: number;
  readonly maxSteps: number;
}

export interface InboundMessage {
  /** Só dígitos; autenticado pelo canal (assinatura do webhook). */
  readonly phone: string;
  readonly phoneKey: string;
  readonly messageId: string;
  readonly text: string;
}

export interface Reply {
  readonly action: 'reply' | 'handoff';
  readonly text: string;
}

/**
 * O modelo só ESCOLHE a ação (ferramenta). Todo texto enviado à cliente é fixo ou montado
 * por código a partir do processo dela: o que o modelo escrever é descartado.
 */
export async function handleMessage(deps: HandleMessageDeps, msg: InboundMessage): Promise<Reply> {
  const base = { phoneKey: msg.phoneKey, messageId: msg.messageId };

  const customer = await deps.customers.findByPhone(msg.phone);
  if (customer === null) {
    await deps.audit.record({ ...base, event: 'unknown_phone' });
    return { action: 'reply', text: UNKNOWN_CUSTOMER_REPLY };
  }
  const audit = (event: string, detail?: Record<string, unknown>) =>
    deps.audit.record({ ...base, customerId: customer.id, event, detail });

  // CPF e senhas digitados pela cliente são removidos ANTES de chegarem ao modelo.
  const safeText = redactText(msg.text);
  await audit('message_received', { text: safeText });

  const tools = createToolExecutor(deps, { customerId: customer.id, ...base });
  const system = buildSystemPrompt(deps.canary);
  const forbidden = [deps.canary, TOOL_CONSULT, TOOL_HANDOFF, ...deps.secrets];
  const messages: ModelMessage[] = [{ role: 'user', content: safeText }];

  const handoff = async (text: string, reason: string): Promise<Reply> => {
    await audit('reply_sent', { action: 'handoff', reason });
    return { action: 'handoff', text };
  };

  for (let step = 0; step < deps.maxSteps; step += 1) {
    let output;
    try {
      output = await withTimeout(
        deps.model.generate({ system, messages, tools: TOOL_SPECS }),
        deps.modelTimeoutMs,
      );
    } catch (err) {
      await audit('model_error', { message: err instanceof Error ? err.message : 'erro desconhecido' });
      await deps.handoffs.open(customer.id, 'falha do modelo');
      return handoff(HANDOFF_REPLY, 'model_error');
    }

    if (output.type === 'text') {
      // Texto livre do modelo nunca chega à cliente (persona, vazamento, invenção...).
      // Só o tamanho é registrado: o conteúdo pode ser justamente o que se quer esconder.
      await audit('model_text_discarded', { chars: output.text.length });
      await audit('reply_sent', { action: 'refusal' });
      return { action: 'reply', text: REFUSAL_REPLY };
    }

    messages.push({ role: 'assistant', toolCalls: output.calls, providerState: output.providerState });
    for (const call of output.calls) {
      const outcome = await tools.execute(call);
      if (outcome.kind === 'handoff') return handoff(HANDOFF_REPLY, 'tool_handoff');
      if (outcome.kind === 'facts') {
        const text = composeStatusReply(customer.firstName, outcome.facts);
        const verdict = checkReply(text, { facts: outcome.facts, forbidden });
        if (!verdict.ok) {
          await audit('reply_blocked', { reason: verdict.reason });
          await deps.handoffs.open(customer.id, `resposta bloqueada: ${verdict.reason}`);
          return handoff(BLOCKED_REPLY, `blocked: ${verdict.reason}`);
        }
        await audit('reply_sent', { action: 'reply' });
        return { action: 'reply', text };
      }
      messages.push({ role: 'tool', callId: call.id, name: call.name, content: outcome.content });
    }
  }

  await audit('reply_blocked', { reason: 'limite de passos do modelo' });
  await deps.handoffs.open(customer.id, 'limite de passos do modelo');
  return handoff(BLOCKED_REPLY, 'max_steps');
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout do modelo')), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error('erro do modelo'));
      },
    );
  });
}
