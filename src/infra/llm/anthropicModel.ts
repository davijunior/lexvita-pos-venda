import Anthropic from '@anthropic-ai/sdk';
import type { LanguageModel, ModelInput, ModelMessage, ModelOutput, ToolCall } from '../../domain/ports.js';


/** Só o que o adaptador usa do SDK: facilita trocar por um dublê nos testes. */
export interface MessagesClient {
  beta: { messages: { create(params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.Messages.BetaMessage> } };
}

const MAX_TOKENS = 4096; // o thinking conta no teto; a resposta final é curta

/**
 * Adaptador do modelo da Anthropic (Messages API, tool use).
 * Não tem nenhuma regra de segurança: o modelo é tratado como não confiável e tudo o que
 * ele devolve passa pelas mesmas barreiras (validação de argumentos, guard de saída).
 */
export class AnthropicModel implements LanguageModel {
  constructor(
    private readonly client: MessagesClient,
    private readonly model: string,
  ) {}

  static fromApiKey(apiKey: string, model: string): AnthropicModel {
    return new AnthropicModel(new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 }), model);
  }

  async generate(input: ModelInput): Promise<ModelOutput> {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: MAX_TOKENS,
      system: input.system,
      messages: toAnthropicMessages(input.messages),
      tools: input.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters as Anthropic.Beta.Messages.BetaTool.InputSchema,
        strict: true,
      })),
      // Sem tool_choice forçado (400 nesses modelos): a restrição é feita pelo prompt + validação.
      output_config: { effort: 'low' },
      // Em recusa de política, a API tenta o modelo de fallback dentro da mesma chamada.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });

    // Recusa, corte por tamanho ou pausa: nada utilizável. O orquestrador transfere para atendente.
    if (response.stop_reason === 'refusal') throw new Error('o modelo recusou a solicitação');
    if (response.stop_reason === 'max_tokens') throw new Error('resposta do modelo cortada por tamanho');
    if (response.stop_reason === 'pause_turn') throw new Error('o modelo pausou o turno');

    const calls: ToolCall[] = [];
    const texts: string[] = [];
    for (const block of response.content) {
      if (block.type === 'tool_use') calls.push({ id: block.id, name: block.name, arguments: block.input });
      else if (block.type === 'text') texts.push(block.text);
    }
    if (calls.length > 0) {
      // O conteúdo bruto (inclui blocos de thinking) precisa voltar intacto no próximo turno.
      return { type: 'tool_calls', calls, providerState: response.content };
    }
    return { type: 'text', text: texts.join('\n') };
  }
}

export function toAnthropicMessages(messages: readonly ModelMessage[]): Anthropic.Beta.Messages.BetaMessageParam[] {
  const out: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  let pendingResults: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
  const flush = () => {
    if (pendingResults.length > 0) {
      out.push({ role: 'user', content: pendingResults }); // todos os resultados em UMA mensagem
      pendingResults = [];
    }
  };
  for (const m of messages) {
    if (m.role === 'tool') {
      pendingResults.push({ type: 'tool_result', tool_use_id: m.callId, content: m.content });
      continue;
    }
    flush();
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content });
    } else {
      const raw = m.providerState;
      out.push({
        role: 'assistant',
        content: Array.isArray(raw)
          ? (raw as Anthropic.Beta.Messages.BetaContentBlockParam[])
          : m.toolCalls.map((c) => ({
              type: 'tool_use' as const,
              id: c.id,
              name: c.name,
              input: (c.arguments ?? {}) as Record<string, unknown>,
            })),
      });
    }
  }
  flush();
  return out;
}
