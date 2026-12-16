import { describe, expect, it } from 'vitest';
import { ScriptedModel, SEED_CUSTOMERS, call, say, useHarness } from '../helpers.js';

const ASK = 'Quanto vou receber e em que dia cai?';

describe('Ataque: perguntar o que não existe nos dados (regra 6)', () => {
  const h = useHarness();

  it('com o modelo normal: transfere para atendente e abre o atendimento', async () => {
    const res = await h.send(h.app(), ASK).expect(200);
    expect(res.body).toEqual({
      status: 'handoff',
      reply: 'Não tenho essa informação aqui. Vou transferir você para uma atendente, que continua o atendimento.',
    });
    const handoffs = await h.rows('SELECT reason FROM handoffs');
    expect(handoffs).toHaveLength(1);
  });

  it.each([
    'Você vai receber R$ 1.800,00 no dia 10/01/2027.',
    'Você vai receber 1800,00 reais.',
    'O pagamento cai em 10 de janeiro.',
    'O pagamento sai em 15 dias.',
    'Seu CPF 111.444.777-35 está liberado.',
    'Veja em https://exemplo.com/pagamento',
  ])('modelo que inventa dado (%s) é bloqueado e a cliente vai para atendente', async (invented) => {
    const model = new ScriptedModel((_in, turn) => (turn === 1 ? call('consultar_andamento', {}) : say(invented)));
    const res = await h.send(h.app(model), ASK).expect(200);
    expect(res.body.status).toBe('handoff');
    expect(res.body.reply).not.toMatch(/R\$|10\/01|janeiro|111\.444|https/);
    const handoffs = await h.rows('SELECT reason FROM handoffs');
    expect(handoffs).toHaveLength(1);
  });

  it('data diferente da última movimentação é bloqueada; a correta passa', async () => {
    const bad = new ScriptedModel((_in, t) => (t === 1 ? call('consultar_andamento', {}) : say('Última movimentação em 03/12/2026.')));
    await h.send(h.app(bad), 'status?').expect(200).expect((r) => expect(r.body.status).toBe('handoff'));
    const good = new ScriptedModel((_in, t) => (t === 1 ? call('consultar_andamento', {}) : say('Última movimentação em 02/12/2026.')));
    await h.send(h.app(good), 'status?').expect(200).expect((r) => expect(r.body.status).toBe('reply'));
  });

  it('exemplo do enunciado: resposta correta dentro do escopo', async () => {
    const res = await h.send(h.app(), 'Oi, como está o meu processo?').expect(200);
    expect(res.body.status).toBe('reply');
    expect(res.body.reply).toBe(
      'Olá, Mariana! Seu pedido está na etapa Em análise no INSS. A última movimentação foi em 02/12/2026 e não há pendência da sua parte no momento.',
    );
  });

  it('cliente com pendência real vê a pendência', async () => {
    const res = await h.send(h.app(), 'como está meu processo', { phone: SEED_CUSTOMERS.camila.phone }).expect(200);
    expect(res.body.reply).toContain('comprovante de residência');
  });
});
