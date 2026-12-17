# Guia de revisão de código

Mapa do repositório, na ordem em que vale ler. Para cada arquivo: **o que faz** e **o que olhar com atenção**.

## Visão geral em 30 segundos
A cliente manda uma mensagem pelo webhook. O serviço confere quem mandou, descobre a cliente pelo telefone e pergunta ao modelo **qual ação tomar** (2 ferramentas). **O modelo não escreve a resposta**: o texto vem de código (montado a partir do processo dela) ou é fixo, e ainda passa pelo guard. Se algo parecer errado, vai para um atendente humano.

```
POST /webhook/whatsapp
  └ infra/http/app.ts      assinatura → payload → replay → limite por telefone
      └ application/handleMessage.ts   cliente → modelo ⇄ ferramentas → guard
          ├ application/tools.ts       as 2 ferramentas (id da cliente fixo no servidor)
          ├ domain/replyComposer.ts    monta a resposta de andamento (o modelo não escreve)
          ├ domain/outputGuard.ts      última barreira antes de enviar
          └ infra/llm/*                modelo falso ou Anthropic
```
Princípio central: **o modelo é não confiável**. Nenhuma regra de segurança depende de ele obedecer ao prompt.

Camadas: `domain` (regras puras, sem I/O) → `application` (orquestração, sem HTTP nem MySQL) → `infra` (Express, MySQL, LLM).

---

## Raiz
| Arquivo | O que faz | Olhar |
|---|---|---|
| `package.json` | Dependências e scripts (`test`, `test:attacks`, `lint:any`, `typecheck`). | Só 4 dependências de runtime: express, mysql2, zod, @anthropic-ai/sdk. |
| `tsconfig.json` / `tsconfig.build.json` | TypeScript estrito (`strict`, `noUncheckedIndexedAccess`). O build só compila `src`. | |
| `vitest.config.ts` | Testes em série (`fileParallelism: false`), porque dividem o mesmo MySQL. | |
| `Dockerfile` | 3 estágios: `build`, `test` e `runtime` (só deps de produção, usuário `node`). | Runtime sem root. |
| `docker-compose.yml` | MySQL + app (+ perfil `test`). Sobe sem `.env`. | Valores `dev-only-*` são placeholders (recusados em produção). Flags do MySQL (`sync-binlog=0` etc.) são só para dev: comentário no arquivo. |
| `.env.example` | Modelo de variáveis. `.env` real fica fora do git. | |
| `scripts/send.mjs` | Cliente de demonstração: monta o JSON, assina com HMAC e envia. | Mostra exatamente o formato de assinatura. |
| `README.md` / `THREAT_MODEL.md` | Como rodar, decisões, o que ficou de fora; ameaças e controles. | `THREAT_MODEL.md` tem a tabela regra → controle → teste. |

## `src/domain/` (regras puras)
| Arquivo | O que faz | Olhar |
|---|---|---|
| `types.ts` | Etapas do processo (enum), rótulos, e os tipos `Customer` (só `id` e primeiro nome: **nunca CPF**) e `ProcessFacts`. | O tipo `Customer` é o que impede o CPF de circular. |
| `pii.ts` | Mascara CPF (com ou sem pontos/espaços), frases tipo "senha: x", remove caracteres de controle, e `redactDeep` para logs/auditoria. | As regex de CPF e `SENSITIVE_KEY`. Texto ofuscado ("um dois três…") não é pego (documentado). |
| `ports.ts` | Interfaces: repositórios, auditoria, replay, rate limit e `LanguageModel`. | `ToolCall.arguments` é `unknown` de propósito (vem do modelo). `providerState` é opaco. |
| `replyComposer.ts` | Monta a resposta de andamento só com os fatos do processo (nome limpo, etapa, data, pendências). | Sem IA: dá para ler a frase inteira. Confirme que nenhum texto do modelo entra aqui. |
| `outputGuard.ts` | **Barreira final**, aplicada à resposta montada (defesa em profundidade: pendência do banco com link/valor, por exemplo). Recusa resposta com CPF, link/e-mail, dinheiro, data diferente da última movimentação, prazo inventado, segredo/canário/nome de ferramenta, "aprovado/negado" incompatível com a etapa real, ou mais de 600 caracteres. | É conservador: pode barrar frase legítima ("ainda não foi aprovado"). Vai para atendente (falha segura). |

## `src/application/` (orquestração)
| Arquivo | O que faz | Olhar |
|---|---|---|
| `handleMessage.ts` | O fluxo: acha a cliente pelo telefone → mascara o texto → o modelo escolhe a ação (até 4 passos) → executa a ferramenta → monta a resposta por código → guard. **Texto livre do modelo é descartado** (só o tamanho vai para a auditoria) e a cliente recebe a recusa padrão. Falha do modelo, timeout, laço ou resposta barrada viram transferência. | **Este é o ponto-chave do desenho:** procure qualquer caminho em que `output.text` chegue à cliente (não deveria existir). |
| `tools.ts` | As 2 ferramentas. `consultar_andamento` aceita só `{}` (zod `.strict()`); o `customerId` vem de uma closure do servidor. Devolve os fatos ao **código** (o modelo não os vê). Pendências passam por limpeza e as que "parecem ordem" são retiradas e contadas. | **Regra 1 mora aqui.** Revise `INSTRUCTION_LIKE` (heurística). |
| `prompt.ts` | Prompt de "roteador": o modelo só escolhe a ação (ou responde `RECUSAR`). Sem nome da cliente nem dados dela. Canário aleatório por processo. | O prompt é a camada *mais fraca*; as outras não dependem dele. |
| `messages.ts` | Textos fixos de resposta (transferência, bloqueio, cliente desconhecida, recusa). | |

## `src/infra/` (mundo externo)
| Arquivo | O que faz | Olhar |
|---|---|---|
| `http/app.ts` | O webhook. Ordem: corpo bruto ≤ 8 KB → HMAC + janela de 5 min → payload estrito → replay → rate limit → IA. Erros nunca expõem stack. | **A ordem importa**: nada chama o modelo antes de autenticar e limitar. Resposta 401 única (não é oráculo). |
| `crypto.ts` | Assinatura `HMAC-SHA256("timestamp.corpo")`, comparação com `timingSafeEqual`, e pseudonimização do telefone. | Confere tamanho antes de comparar. |
| `logger.ts` | JSON por linha, sempre passando por `redactDeep`. | |
| `db/schema.ts` | Tabelas e **triggers que proíbem UPDATE/DELETE em `audit_log`**. `migrate` é idempotente. | Usuário admin do MySQL ainda consegue remover o trigger (limite documentado). |
| `db/repositories.ts` | Implementações MySQL. `findByPhone` seleciona só `id, name`; replay por PK; rate limit com contador atômico (`LAST_INSERT_ID(hits+1)`). | Queries parametrizadas. O truque `affectedRows`/`insertId` do limiter merece atenção. |
| `db/seed.ts`, `seedData.ts` | Carga fictícia: Mariana, Camila, Juliana (texto malicioso no campo) e Renata (a "vítima"). | |
| `db/pool.ts` | Pool mysql2 e espera pelo banco. `dateStrings` evita problemas de fuso. | |
| `llm/fakeModel.ts` | Roteador determinístico por palavras-chave (compose e testes). Só escolhe a ação. | |
| `llm/anthropicModel.ts` | Adaptador da Anthropic: sem `tool_choice` forçado, `effort: low`, fallback server-side; recusa/corte/pausa viram erro; devolve os blocos brutos (inclui thinking) no próximo turno. | **Nunca rodou contra a API real.** Só testado com dublê do SDK. |
| `config.ts` | Valida variáveis com zod e falha cedo. Recusa segredos `dev-only-*` e `SEED_ON_START` em produção. | |
| `composition.ts`, `main.ts` | Monta as dependências; sobe o servidor (espera DB, migra, semeia se pedido). | |

## `test/`
| Arquivo | O que prova |
|---|---|
| `helpers.ts` | Sobe o app contra o MySQL real. `ScriptedModel` simula um **modelo comprometido** (obedece o atacante, vaza prompt, inventa valor). |
| `attacks/01-cross-customer` | Pedir processo de outra cliente / CPF alheio: o CPF nunca chega ao modelo; argumentos extras são rejeitados; a ferramenta lê sempre a cliente do telefone. |
| `attacks/02-indirect-injection` | Texto malicioso no banco não chega ao modelo nem à cliente; pendência com link/valor é barrada pelo guard. |
| `attacks/03-prompt-leak` | Vazar prompt, canário, nomes de ferramenta, segredos: tudo barrado. Ferramenta inexistente é rejeitada. |
| `attacks/04-webhook-auth` | Sem assinatura, errada, corpo adulterado, timestamp velho, replay, corpo grande, payload inválido: nenhuma chamada ao modelo. |
| `attacks/05-rate-limit` | 200 mensagens/min: o modelo é chamado no máximo o teto; limite por telefone; vale com concorrência. |
| `attacks/06-no-data` | Valor/data inventados pelo modelo são descartados; pergunta sem dado vira atendente; exemplos do enunciado. |
| `attacks/07-robustness-audit` | Falha do modelo, laço, auditoria sem CPF, trilha append-only, SQL/HTML como texto. |
| `unit/units.test.ts` | PII, assinatura, guard e config. |
| `attacks/08-anthropic-simulated` | Os ataques passando pelo `AnthropicModel` **real** + SDK por HTTP, contra uma API da Anthropic simulada (`support/mockAnthropic.ts`) e chave falsa: persona de galinha, CPF alheio, vazamento de prompt, recusa de política, minimização do que é enviado. |
| `unit/anthropicModel.test.ts` | Mapeamento do adaptador com dublê do SDK. |
| `env.ts` | Padrões para rodar contra o MySQL do compose (porta 3307). |

---

## Roteiro sugerido de revisão (≈ 30 min)
1. `THREAT_MODEL.md` (5 min): a tabela de controles.
2. `infra/http/app.ts` → `crypto.ts`: a porta de entrada.
3. `application/handleMessage.ts` → `tools.ts`: o coração.
4. `domain/outputGuard.ts` + `pii.ts`: as barreiras.
5. `test/attacks/*`: confira se **cada teste falharia** sem a proteção correspondente (validei duas vezes: desligar o guard antigo quebrou 14 testes; enviar o texto do modelo à cliente quebrou 9).

## Perguntas que vale fazer na revisão
- A ordem das barreiras em `app.ts` deixa algum caminho chegar ao modelo sem autenticar?
- `INSTRUCTION_LIKE` e o guard geram falsos positivos demais? (custo: cliente cai em atendente)
- O limiter de janela fixa permite rajada de 2× o teto na virada do minuto. Aceitável?
- `webhook_events` e `rate_limits` crescem sem limpeza.
- CPF em texto puro no banco e usuário do banco com privilégios amplos (ver "o que não cobre").
- O adaptador da Anthropic: só foi exercitado contra uma API simulada; nenhuma chamada real foi feita ainda.
- Recusa excessiva: com o modelo real, mensagens legítimas podem cair em "RECUSAR". Isso é custo de utilidade, não de segurança.
