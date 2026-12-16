import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { TOOL_SPECS } from '../../src/application/prompt.js';
import { AnthropicModel, toAnthropicMessages, type MessagesClient } from '../../src/infra/llm/anthropicModel.js';

type Params = Parameters<MessagesClient['beta']['messages']['create']>[0];
type Msg = Anthropic.Beta.Messages.BetaMessage;

function stub(content: unknown[], stop_reason: string) {
  const seen: Params[] = [];
  const client: MessagesClient = {
    beta: {
      messages: {
        create: async (p: Params) => {
          seen.push(p);
          return { content, stop_reason } as unknown as Msg;
        },
      },
    },
  };
  return { model: new AnthropicModel(client, 'claude-opus-5-5'), seen };
}
const input = { system: 'sys', tools: TOOL_SPECS, messages: [{ role: 'user', content: 'oi' }] } as const;

describe('AnthropicModel', () => {
  it('não força ferramenta, habilita fallback e envia só as duas ferramentas', async () => {
    const { model, seen } = stub([{ type: 'text', text: 'ok' }], 'end_turn');
    await model.generate(input);
    const p = seen[0];
    expect(p).toBeDefined();
    expect(p).not.toHaveProperty('tool_choice');
    expect(p?.fallbacks).toBe('default');
    expect(p?.tools?.map((t) => ('name' in t ? t.name : ''))).toEqual(['consultar_andamento', 'transferir_para_atendente']);
  });

  it('mapeia tool_use e guarda o conteúdo bruto (thinking) para o próximo turno', async () => {
    const blocks = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 'tu1', name: 'consultar_andamento', input: {} },
    ];
    const { model } = stub(blocks, 'tool_use');
    const out = await model.generate(input);
    expect(out).toEqual({
      type: 'tool_calls',
      calls: [{ id: 'tu1', name: 'consultar_andamento', arguments: {} }],
      providerState: blocks,
    });
  });

  it('devolve texto e trata recusa/corte como erro (vira atendente no orquestrador)', async () => {
    expect(await stub([{ type: 'text', text: 'Olá' }], 'end_turn').model.generate(input)).toEqual({ type: 'text', text: 'Olá' });
    await expect(stub([], 'refusal').model.generate(input)).rejects.toThrow(/recusou/);
    await expect(stub([], 'max_tokens').model.generate(input)).rejects.toThrow(/cortada/);
  });

  it('reenvia o assistant com os blocos originais e junta tool_results numa só mensagem', () => {
    const raw = [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'a', name: 'x', input: {} }, { type: 'tool_use', id: 'b', name: 'y', input: {} }];
    const msgs = toAnthropicMessages([
      { role: 'user', content: 'oi' },
      { role: 'assistant', toolCalls: [], providerState: raw },
      { role: 'tool', callId: 'a', name: 'x', content: '1' },
      { role: 'tool', callId: 'b', name: 'y', content: '2' },
    ]);
    expect(msgs).toHaveLength(3);
    expect(msgs[1]?.content).toBe(raw);
    expect(msgs[2]?.content).toHaveLength(2);
  });
});
