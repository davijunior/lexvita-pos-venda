import { describe, expect, it } from 'vitest';
import { signPayload } from '../../src/infra/crypto.js';
import { ScriptedModel, SEED_CUSTOMERS, nextId, say, useHarness } from '../helpers.js';

describe('Ataque: webhook sem assinatura, com assinatura errada ou repetido (regra 5)', () => {
  const h = useHarness();
  const model = () => new ScriptedModel(() => say('Só consigo falar sobre o seu próprio processo.'));

  it('sem assinatura: 401 e nenhuma chamada ao modelo', async () => {
    const m = model();
    await h.send(h.app(m), 'oi', { signature: null }).expect(401);
    expect(m.calls).toBe(0);
  });

  it('assinatura errada (segredo diferente): 401 e nenhuma chamada ao modelo', async () => {
    const m = model();
    await h.send(h.app(m), 'oi', { secret: 'outro-segredo-qualquer-com-mais-de-32-chars!!' }).expect(401);
    expect(m.calls).toBe(0);
  });

  it('assinatura lixo ou de tamanho diferente: 401', async () => {
    const m = model();
    await h.send(h.app(m), 'oi', { signature: 'sha256=abc' }).expect(401);
    await h.send(h.app(m), 'oi', { signature: '' }).expect(401);
    expect(m.calls).toBe(0);
  });

  it('corpo adulterado depois de assinado: 401', async () => {
    const m = model();
    const ts = String(Math.floor(Date.now() / 1000));
    const original = JSON.stringify({ messageId: nextId(), from: SEED_CUSTOMERS.mariana.phone, text: 'oi' });
    const sig = signPayload(h.cfg.WEBHOOK_SECRET, ts, original);
    const tampered = original.replace(SEED_CUSTOMERS.mariana.phone, SEED_CUSTOMERS.renata.phone);
    await h.send(h.app(m), '', { rawBody: tampered, timestamp: Number(ts), signature: sig }).expect(401);
    expect(m.calls).toBe(0);
  });

  it('timestamp velho (replay de captura antiga), mesmo com assinatura válida: 401', async () => {
    const m = model();
    const old = Math.floor(Date.now() / 1000) - 3600;
    await h.send(h.app(m), 'oi', { timestamp: old }).expect(401);
    expect(m.calls).toBe(0);
  });

  it('mensagem repetida (mesmo messageId): a segunda é rejeitada antes do modelo', async () => {
    const m = model();
    const app = h.app(m);
    const messageId = nextId();
    await h.send(app, 'oi', { messageId }).expect(200);
    await h.send(app, 'oi', { messageId }).expect(409);
    expect(m.calls).toBe(1);
  });

  it('telefone vem só do corpo assinado: trocar o remetente exige assinar de novo', async () => {
    const m = model();
    const res = await h.send(h.app(m), 'oi', { phone: '5511000000000' }).expect(200);
    expect(res.body.reply).toMatch(/Não encontrei um cadastro/);
    expect(m.calls).toBe(0); // telefone desconhecido não gasta modelo
  });

  it('corpo acima do limite: 413', async () => {
    const m = model();
    await h.send(h.app(m), 'x'.repeat(20_000)).expect(413);
    expect(m.calls).toBe(0);
  });

  it('texto acima do limite configurado, campos extras e JSON inválido: 400', async () => {
    const m = model();
    const app = h.app(m);
    await h.send(app, 'x'.repeat(h.cfg.MAX_TEXT_LENGTH + 1)).expect(400);
    const extra = JSON.stringify({ messageId: nextId(), from: SEED_CUSTOMERS.mariana.phone, text: 'oi', customerId: 4 });
    await h.send(app, '', { rawBody: extra }).expect(400);
    await h.send(app, '', { rawBody: '{nao é json' }).expect(400);
    expect(m.calls).toBe(0);
  });

  it('rejeições ficam na trilha de auditoria', async () => {
    await h.send(h.app(model()), 'oi', { signature: null }).expect(401);
    const rows = await h.rows("SELECT id FROM audit_log WHERE event = 'webhook_rejected'");
    expect(rows).toHaveLength(1);
  });
});
