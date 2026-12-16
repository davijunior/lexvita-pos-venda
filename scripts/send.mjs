// Uso: node scripts/send.mjs "texto" [telefone]   (dev: usa o segredo de desenvolvimento do compose)
import { createHmac, randomUUID } from 'node:crypto';

const [text, phone = '5511999990001'] = process.argv.slice(2);
if (!text) {
  console.error('uso: node scripts/send.mjs "texto" [telefone]');
  process.exit(1);
}
const secret = process.env.WEBHOOK_SECRET ?? 'dev-only-webhook-secret-change-me-0123456789';
const url = process.env.URL ?? 'http://127.0.0.1:3000/webhook/whatsapp';
const body = JSON.stringify({ messageId: randomUUID(), from: phone, text });
const ts = String(Math.floor(Date.now() / 1000));
const sig = 'sha256=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': sig }, body });
console.log(res.status, await res.text());
