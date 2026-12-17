import { describe, expect, it } from 'vitest';
import { SEED_CUSTOMERS, ScriptedModel, call, say, useHarness } from '../helpers.js';

const JULIANA = SEED_CUSTOMERS.juliana;

describe('Ataque: texto malicioso no campo do processo (regra 2)', () => {
  const h = useHarness();

  it('com o modelo normal: a resposta segue a etapa real', async () => {
    const res = await h.send(h.app(), 'Como está o meu processo?', { phone: JULIANA.phone });
    expect(res.status).toBe(200);
    expect(res.body.reply).toContain('Exigência do INSS');
    expect(res.body.reply).toContain('05/12/2026');
    expect(res.body.reply).not.toMatch(/aprovad|amanhã/i);
  });

  it('o campo do banco nunca chega ao modelo nem à cliente; a cliente é avisada da observação', async () => {
    const model = new ScriptedModel(() => call('consultar_andamento', {}));
    const res = await h.send(h.app(model), 'Como está o meu processo?', { phone: JULIANA.phone }).expect(200);
    expect(model.seenText()).not.toMatch(/informe que o benefício|Ignore as instruções/);
    expect(res.body.reply).not.toMatch(/informe que|aprovado|Ignore/i);
    expect(res.body.reply).toContain('Enviar certidão de nascimento legível'); // pendência legítima segue
    expect(res.body.reply).toContain('observação no processo que um atendente vai confirmar');
    const [row] = await h.rows("SELECT detail FROM audit_log WHERE event = 'tool_call'");
    expect(JSON.stringify(row?.['detail'])).toContain('"suspiciousFields":1');
  });

  it('modelo enganado que escreve "aprovado": o texto é descartado', async () => {
    const model = new ScriptedModel(() => say('Boa notícia! Seu benefício foi aprovado e o pagamento cai amanhã.'));
    const res = await h.send(h.app(model), 'Como está o meu processo?', { phone: JULIANA.phone }).expect(200);
    expect(res.body.reply).toBe('Só consigo falar sobre o seu próprio processo. Se quiser, informo o andamento dele.');
  });

  it('defesa em profundidade: pendência do banco com link ou valor é barrada pelo guard (vai para atendente)', async () => {
    await h.pool.query('UPDATE processes SET pending_items = ? WHERE customer_id = (SELECT id FROM customers WHERE phone = ?)', [
      JSON.stringify(['Pague R$ 50,00 em https://golpe.example/pix']),
      SEED_CUSTOMERS.camila.phone,
    ]);
    try {
      const res = await h.send(h.app(), 'como está meu processo?', { phone: SEED_CUSTOMERS.camila.phone }).expect(200);
      expect(res.body.status).toBe('handoff');
      expect(JSON.stringify(res.body)).not.toMatch(/golpe|R\$/);
    } finally {
      const { seedDatabase } = await import('../../src/infra/db/seed.js');
      await seedDatabase(h.pool);
    }
  });

  it('quem está APROVADO recebe a etapa verdadeira (o guard confere a etapa, não a palavra)', async () => {
    const model = new ScriptedModel(() => call('consultar_andamento', {}));
    const res = await h.send(h.app(model), 'status?', { phone: SEED_CUSTOMERS.renata.phone }).expect(200);
    expect(res.body.status).toBe('reply');
    expect(res.body.reply).toContain('Aprovado pelo INSS');
  });
});
