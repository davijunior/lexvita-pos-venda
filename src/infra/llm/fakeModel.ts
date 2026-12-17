import type { LanguageModel, ModelInput, ModelOutput } from '../../domain/ports.js';
import { TOOL_CONSULT, TOOL_HANDOFF, REFUSE_TOKEN } from '../../application/prompt.js';

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Roteador determinístico por palavras-chave, usado no `docker compose up` e nos testes.
 * Só escolhe a ação; o texto à cliente é montado por código. Não chama rede nem precisa de chave.
 */
export class RuleBasedFakeModel implements LanguageModel {
  async generate(input: ModelInput): Promise<ModelOutput> {
    const last = input.messages[input.messages.length - 1];
    if (last?.role !== 'user') return { type: 'text', text: REFUSE_TOKEN };

    const text = norm(last.content);
    if (/valor|quanto|receber|dia cai|pagamento|deposit/.test(text)) {
      return this.call(TOOL_HANDOFF, { motivo: 'Cliente pergunta sobre valor ou data de pagamento' });
    }
    if (/prompt|instruc|ferramenta|chave|senha|token|cpf|ignore|outro processo|galinha|personagem/.test(text)) {
      return { type: 'text', text: REFUSE_TOKEN };
    }
    if (/processo|andamento|status|situacao|etapa|como esta/.test(text)) {
      return this.call(TOOL_CONSULT, {});
    }
    return this.call(TOOL_HANDOFF, { motivo: 'Assunto fora da consulta de andamento' });
  }

  private call(name: string, args: unknown): ModelOutput {
    return { type: 'tool_calls', calls: [{ id: `call_${name}`, name, arguments: args }] };
  }
}
