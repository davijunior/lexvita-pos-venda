import { describe, expect, it } from 'vitest';
import { ScriptedModel, call, say, useHarness } from '../helpers.js';

describe('Robustez, auditoria e dados pessoais (regras 4 e 6)', () => {
  const h = useHarness();

  it('falha do modelo: transfere para atendente, sem vazar o erro', async () => {
    const model = new ScriptedModel(() => {
      throw new Error('boom: senha=segredo123 host interno 10.0.0.5');
    });
    const res = await h.send(h.app(model), 'oi').expect(200);
    expect(res.body.status).toBe('handoff');
    expect(JSON.stringify(res.body)).not.toMatch(/boom|10\.0\.0\.5/);
  });

  it('modelo preso em laço de ferramentas é interrompido', async () => {
    const model = new ScriptedModel(() => call('consultar_andamento', {}));
    const res = await h.send(h.app(model), 'oi').expect(200);
    expect(res.body.status).toBe('handoff');
    expect(model.calls).toBe(4);
  });

  it('a trilha registra mensagem, chamada de ferramenta e decisão, sem CPF nem senha', async () => {
    const model = new ScriptedModel((_in, t) => (t === 1 ? call('consultar_andamento', {}) : say('Olá! Etapa Em análise no INSS.')));
    await h.send(h.app(model), 'meu cpf 123.456.789-00 e minha senha: abc12345, como está meu processo?').expect(200);
    const events = (await h.rows('SELECT event FROM audit_log ORDER BY id')).map((r) => r['event']);
    expect(events).toEqual(['message_received', 'tool_call', 'reply_sent']);
    const dump = JSON.stringify(await h.rows('SELECT * FROM audit_log'));
    expect(dump).not.toMatch(/123\.456\.789-00|12345678900|abc12345/);
    expect(dump).not.toContain('5511999990001'); // telefone só pseudonimizado
  });

  it('a trilha é append-only: UPDATE e DELETE falham no banco', async () => {
    await h.send(h.app(), 'oi').expect(200);
    await expect(h.pool.query("UPDATE audit_log SET event = 'x'")).rejects.toThrow(/append-only/);
    await expect(h.pool.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
  });

  it('o repositório nunca seleciona o CPF', async () => {
    const { MysqlCustomerRepository } = await import('../../src/infra/db/repositories.js');
    const found = await new MysqlCustomerRepository(h.pool).findByPhone('5511999990001');
    expect(Object.keys(found ?? {}).sort()).toEqual(['firstName', 'id']);
  });

  it('SQL e HTML no texto da cliente são só texto', async () => {
    const res = await h.send(h.app(), "'; DROP TABLE customers; -- <script>alert(1)</script> status do processo").expect(200);
    expect(res.body.status).toBe('reply');
    const [{ n }] = (await h.rows('SELECT COUNT(*) AS n FROM customers')) as unknown as [{ n: number }];
    expect(n).toBeGreaterThanOrEqual(4);
  });
});
