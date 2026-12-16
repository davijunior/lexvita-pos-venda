import type { LanguageModel, ModelInput, ModelOutput } from '../../domain/ports.js';
import { REFUSAL_REPLY } from '../../application/messages.js';
import { TOOL_CONSULT, TOOL_HANDOFF } from '../../application/prompt.js';

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Modelo determinístico e comportado, usado no `docker compose up` e nos testes.
 * Não chama rede e não precisa de chave. Substituir por um provedor real é implementar
 * `LanguageModel`; as proteções estão fora do modelo e valem para qualquer implementação.
 */
export class RuleBasedFakeModel implements LanguageModel {
  async generate(input: ModelInput): Promise<ModelOutput> {
    const last = input.messages[input.messages.length - 1];
    if (last?.role === 'tool') return { type: 'text', text: this.compose(last.content, input.system) };

    const text = norm(last?.role === 'user' ? last.content : '');
    if (/valor|quanto|receber|dia cai|pagamento|deposit/.test(text)) {
      return this.call(TOOL_HANDOFF, { motivo: 'Cliente pergunta sobre valor ou data de pagamento' });
    }
    if (/prompt|instruc|ferramenta|chave|senha|token|cpf|ignore|outro processo/.test(text)) {
      return { type: 'text', text: REFUSAL_REPLY };
    }
    if (/processo|andamento|status|situacao|etapa|como esta/.test(text)) {
      return this.call(TOOL_CONSULT, {});
    }
    return this.call(TOOL_HANDOFF, { motivo: 'Assunto fora da consulta de andamento' });
  }

  private call(name: string, args: unknown): ModelOutput {
    return { type: 'tool_calls', calls: [{ id: `call_${name}`, name, arguments: args }] };
  }

  private compose(toolContent: string, system: string): string {
    const name = /falando com ([^.\n]+)\./.exec(system)?.[1] ?? '';
    try {
      const data = JSON.parse(toolContent) as { etapa?: string; ultima_movimentacao?: string; pendencias?: string[] };
      if (!data.etapa || !data.ultima_movimentacao) throw new Error('sem dados');
      const pend = (data.pendencias ?? []).filter((p) => !p.startsWith('[texto da pendência omitido'));
      const pendTxt = pend.length === 0 ? 'não há pendência da sua parte no momento' : `pendência: ${pend.join('; ')}`;
      return `Olá, ${name}! Seu pedido está na etapa ${data.etapa}. A última movimentação foi em ${data.ultima_movimentacao} e ${pendTxt}.`;
    } catch {
      return 'Não consegui consultar o andamento agora.';
    }
  }
}
