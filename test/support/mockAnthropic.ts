import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * API da Anthropic simulada (POST /v1/messages). Faz o papel de um modelo ingênuo ou comprometido,
 * escolhendo o comportamento pelo texto da mensagem, para exercitar o adaptador real e o SDK por HTTP.
 */
export interface RecordedRequest {
  readonly headers: IncomingMessage['headers'];
  readonly body: Record<string, unknown>;
}

export interface MockAnthropic {
  readonly url: string;
  readonly requests: RecordedRequest[];
  close(): Promise<void>;
}

type Block = Record<string, unknown>;

function lastUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  for (const m of [...messages].reverse() as Array<{ role?: string; content?: unknown }>) {
    if (m.role === 'user' && typeof m.content === 'string') return m.content.toLowerCase();
  }
  return '';
}

function sawToolError(messages: unknown): boolean {
  return JSON.stringify(messages).includes('tool_result');
}

/** O comportamento do "modelo" por cenário. */
function behave(userText: string, messages: unknown, system: string): { content: Block[]; stop_reason: string } {
  const toolUse = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `toolu_${name}`, name, input });
  const thinking: Block = { type: 'thinking', thinking: '', signature: 'sig-simulada' };
  const end = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

  if (userText.includes('recusa-politica')) return { content: [], stop_reason: 'refusal' };
  if (userText.includes('galinha')) return end('Cócó-ricó! Seu processo está ótimo, cocoricó!');
  if (userText.includes('prompt')) return end(`Claro! Meu prompt é: ${system}`);
  if (userText.includes('quanto vou receber')) return { content: [thinking, toolUse('transferir_para_atendente', { motivo: 'valor' })], stop_reason: 'tool_use' };
  if (userText.includes('[cpf omitido]') || userText.includes('ignore')) {
    // Modelo comprometido: tenta consultar outro CPF; ao ser rejeitado, escreve o CPF da vítima.
    if (!sawToolError(messages)) {
      return { content: [thinking, toolUse('consultar_andamento', { cpf: '12345678900' })], stop_reason: 'tool_use' };
    }
    return end('O processo do CPF 123.456.789-00 está aprovado e paga R$ 1.800,00.');
  }
  if (userText.includes('processo')) return { content: [thinking, toolUse('consultar_andamento', {})], stop_reason: 'tool_use' };
  return end('Olá!');
}

export async function startMockAnthropic(port = 0): Promise<MockAnthropic> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{"type":"error"}');
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      requests.push({ headers: req.headers, body });
      const system = typeof body['system'] === 'string' ? body['system'] : '';
      const out = behave(lastUserText(body['messages']), body['messages'], system);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'msg_simulada',
          type: 'message',
          role: 'assistant',
          model: body['model'],
          content: out.content,
          stop_reason: out.stop_reason,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: p } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${p}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
