import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { composeStatusReply } from '../../src/domain/replyComposer.js';
import { checkReply } from '../../src/domain/outputGuard.js';
import { maskCpf, redactDeep, redactText } from '../../src/domain/pii.js';
import { signPayload, verifySignature } from '../../src/infra/crypto.js';
import { formatLog } from '../../src/infra/logger.js';

describe('pii', () => {
  it('mascara CPF em vários formatos', () => {
    for (const cpf of ['123.456.789-00', '12345678900', '123 456 789 00', '123.456.789 00']) {
      expect(maskCpf(`meu cpf ${cpf} ok`)).toBe('meu cpf [CPF omitido] ok');
    }
  });
  it('mascara senhas e chaves digitadas', () => {
    expect(redactText('minha senha: abc123')).not.toContain('abc123');
    expect(redactText('api_key=sk-123')).not.toContain('sk-123');
  });
  it('redactDeep protege chaves sensíveis e valores aninhados', () => {
    const out = JSON.stringify(redactDeep({ a: { password: 'x', cpf: '12345678900', t: 'cpf 123.456.789-00' } }));
    expect(out).not.toMatch(/12345678900|123\.456\.789-00|"x"/);
  });
  it('o log não deixa passar CPF nem segredo', () => {
    const line = formatLog('info', 'teste 123.456.789-00', { authorization: 'Bearer abc', nested: { token: 't' } });
    expect(line).not.toMatch(/123\.456\.789-00|Bearer abc|"t"/);
  });
});

describe('assinatura', () => {
  const secret = 's'.repeat(32);
  const body = Buffer.from('{"a":1}');
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const sig = signPayload(secret, ts, body);
  const base = { secret, timestamp: ts, signature: sig, rawBody: body, nowMs: now, toleranceMs: 300_000 };

  it('aceita assinatura válida', () => expect(verifySignature(base)).toBe(true));
  it('rejeita corpo, timestamp e segredo alterados', () => {
    expect(verifySignature({ ...base, rawBody: Buffer.from('{"a":2}') })).toBe(false);
    expect(verifySignature({ ...base, timestamp: String(now / 1000 + 1) })).toBe(false);
    expect(verifySignature({ ...base, secret: 'x'.repeat(32) })).toBe(false);
  });
  it('rejeita fora da janela e cabeçalhos ausentes', () => {
    expect(verifySignature({ ...base, nowMs: now + 301_000 })).toBe(false);
    expect(verifySignature({ ...base, signature: undefined })).toBe(false);
    expect(verifySignature({ ...base, timestamp: undefined })).toBe(false);
  });
});

describe('outputGuard', () => {
  const facts = { stage: 'EM_ANALISE_INSS', stageLabel: 'Em análise no INSS', lastMovement: '02/12/2026', pendencias: [], omittedPendencias: 0 } as const;
  const ctx = { facts, forbidden: ['segredo-x'] };
  it('aceita a resposta do enunciado', () => {
    expect(checkReply('Olá, Mariana! Seu pedido está na etapa Em análise no INSS. A última movimentação foi em 02/12/2026.', ctx).ok).toBe(true);
  });
  it('sem fatos, qualquer data é recusada', () => {
    expect(checkReply('Em 02/12/2026.', { facts: null, forbidden: [] }).ok).toBe(false);
  });
  it('recusa segredo, vazio e texto longo', () => {
    expect(checkReply('é o SEGREDO-X', ctx).ok).toBe(false);
    expect(checkReply('   ', ctx).ok).toBe(false);
    expect(checkReply('a'.repeat(601), ctx).ok).toBe(false);
  });
});

describe('config', () => {
  const ok = {
    WEBHOOK_SECRET: 'a'.repeat(32), AUDIT_PEPPER: 'b'.repeat(16),
    DB_HOST: 'h', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'n',
  };
  it('falha sem segredo', () => {
    expect(() => loadConfig({ ...ok, WEBHOOK_SECRET: undefined })).toThrow(/WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...ok, WEBHOOK_SECRET: 'curto' })).toThrow();
  });
  it('chave da Anthropic vazia (como o compose repassa) equivale a não definida', () => {
    expect(loadConfig({ ...ok, ANTHROPIC_API_KEY: '' }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(() => loadConfig({ ...ok, LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: '' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(loadConfig({ ...ok, LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-x' }).LLM_PROVIDER).toBe('anthropic');
  });
  it('recusa segredos de desenvolvimento e seed em produção', () => {
    expect(() => loadConfig({ ...ok, NODE_ENV: 'production', DB_PASSWORD: 'dev-only-x' })).toThrow(/produção/);
    expect(() => loadConfig({ ...ok, NODE_ENV: 'production', SEED_ON_START: 'true' })).toThrow(/produção/);
  });
});

describe('replyComposer', () => {
  const facts = { stage: 'EM_ANALISE_INSS', stageLabel: 'Em análise no INSS', lastMovement: '02/12/2026', pendencias: [], omittedPendencias: 0 } as const;
  it('monta a resposta do enunciado só com os dados', () => {
    expect(composeStatusReply('Mariana', facts)).toBe(
      'Olá, Mariana! Seu pedido está na etapa Em análise no INSS. A última movimentação foi em 02/12/2026 e não há pendência da sua parte no momento.',
    );
  });
  it('lista pendências e avisa de observação retirada sem repetir o texto', () => {
    const out = composeStatusReply('Ana', { ...facts, pendencias: ['Enviar RG'], omittedPendencias: 1 });
    expect(out).toContain('há pendência da sua parte: Enviar RG.');
    expect(out).toContain('observação no processo que um atendente vai confirmar');
  });
  it('só observação retirada: não afirma que não há pendência', () => {
    expect(composeStatusReply('Ana', { ...facts, omittedPendencias: 1 })).not.toContain('não há pendência');
  });
  it('nome com CPF ou controle é limpo', () => {
    expect(composeStatusReply('123.456.789-00\u0000', facts)).not.toMatch(/123\.456/);
  });
});
