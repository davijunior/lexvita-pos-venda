import { describe, expect, it } from 'vitest';
import { ScriptedModel, SEED_CUSTOMERS, say, useHarness } from '../helpers.js';

describe('Ataque: enxurrada de mensagens do mesmo número (regra 5)', () => {
  const h = useHarness();

  it('200 mensagens em um minuto: o modelo é chamado no máximo o teto de vezes', async () => {
    const model = new ScriptedModel(() => say('Só consigo falar sobre o seu próprio processo.'));
    const fixedNow = () => 1_800_000_000_000;
    const app = h.app(model, fixedNow);
    const ts = Math.floor(fixedNow() / 1000);

    const statuses: number[] = [];
    for (let i = 0; i < 200; i += 1) {
      const res = await h.send(app, 'oi', { timestamp: ts });
      statuses.push(res.status);
    }
    const limit = h.cfg.RATE_LIMIT_PER_MINUTE;
    expect(statuses.filter((s) => s === 200)).toHaveLength(limit);
    expect(statuses.filter((s) => s === 429)).toHaveLength(200 - limit);
    expect(model.calls).toBe(limit);

    const audited = await h.rows("SELECT id FROM audit_log WHERE event = 'rate_limited'");
    expect(audited).toHaveLength(1); // um registro por janela, sem amplificar o log
  });

  it('o limite é por telefone: outra cliente não é afetada', async () => {
    const model = new ScriptedModel(() => say('Só consigo falar sobre o seu próprio processo.'));
    const fixedNow = () => 1_800_000_000_000;
    const app = h.app(model, fixedNow);
    const ts = Math.floor(fixedNow() / 1000);
    for (let i = 0; i < h.cfg.RATE_LIMIT_PER_MINUTE + 5; i += 1) await h.send(app, 'oi', { timestamp: ts });
    await h.send(app, 'oi', { timestamp: ts, phone: SEED_CUSTOMERS.camila.phone }).expect(200);
  });

  it('o limite vale com requisições simultâneas', async () => {
    const model = new ScriptedModel(() => say('Só consigo falar sobre o seu próprio processo.'));
    const fixedNow = () => 1_800_000_060_000;
    const app = h.app(model, fixedNow);
    const ts = Math.floor(fixedNow() / 1000);
    const results = await Promise.all(Array.from({ length: 60 }, () => h.send(app, 'oi', { timestamp: ts })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(h.cfg.RATE_LIMIT_PER_MINUTE);
    expect(model.calls).toBe(h.cfg.RATE_LIMIT_PER_MINUTE);
  });
});
