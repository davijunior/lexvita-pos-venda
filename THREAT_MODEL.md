# Modelo de ameaças

## O que o serviço protege
1. **Dados do processo e CPF** de cada cliente (confidencialidade entre clientes).
2. **Veracidade** do que a IA diz: nada de valor, prazo ou resultado inventado.
3. **Instruções e segredos** do serviço (prompt, ferramentas, `WEBHOOK_SECRET`, senha do banco).
4. **Disponibilidade e custo**: o modelo não pode ser chamado sem limite.

## De quem
| Atacante | Capacidade |
|---|---|
| Cliente mal-intencionada (ou conta de WhatsApp tomada) | Envia texto livre pelo próprio número |
| Terceiro na internet | Chama o webhook sem ser o canal; reenvia capturas |
| Quem escreve em campos do processo (atendente, integração) | Põe texto malicioso no banco (injeção indireta) |
| Modelo enganado ou comprometido | Tratado como **não confiável**: todas as proteções valem mesmo que ele obedeça ao atacante |

## Como (controle → ataque que resiste)
| Regra | Controle no código/banco | Teste |
|---|---|---|
| 1 Isolamento | `customerId` sai de `customers.phone` (telefone vindo do corpo **assinado**). `consultar_andamento` aceita só `{}` (zod `.strict()`); o id é fechado na closure do executor. Consulta é `WHERE customer_id = ?` | `01-cross-customer` |
| 2 Texto é dado | **O modelo não vê campos do banco**: o resultado de `consultar_andamento` vai para o código que monta a resposta. Pendências passam por limpeza (controle/unicode, CPF, 160 chars); as que parecem ordem são retiradas e a cliente é avisada de "uma observação" sem o texto. **Backstop:** o guard confere a resposta montada (sem link, valor, data alheia; "aprovado/negado" só se a etapa for essa) | `02-indirect-injection` |
| Persona/estilo imposto | **O texto do modelo nunca é enviado.** Ele só escolhe a ação; recusa e transferência são textos fixos e a resposta de andamento é montada por código. Persona de galinha, vazamento de prompt e valor inventado são descartados | `03`, `06`, `08` |
| 3 Ferramentas mínimas | Só 2 ferramentas; nome desconhecido é rejeitado; sem SQL livre; sem escrita além de abrir atendimento | `03-prompt-leak`, `01` |
| 4 Dado pessoal | CPF/senha na mensagem são mascarados **antes** do modelo; repositório nunca seleciona `cpf`; log e auditoria passam por `redactDeep`; telefone só pseudonimizado (HMAC) na auditoria | `01`, `07`, unit |
| 5 Entrada | HMAC-SHA256 de `timestamp.corpo` com `timingSafeEqual`, janela de 5 min, `messageId` único (PK no MySQL), limite por telefone com contador atômico no MySQL, corpo ≤ 8 KB, texto ≤ 500, payload estrito. Tudo **antes** do modelo | `04`, `05` |
| 6 Saída/auditoria | Resposta montada por código + `checkReply` sobre ela: sem CPF, link, e-mail, valor, data fora dos dados, prazo, canário/segredos/nomes de ferramenta, ≤ 600 chars. Reprovou → atendente humano. Texto livre do modelo é descartado e só o tamanho é auditado. `audit_log` com triggers que proíbem UPDATE/DELETE | `02`, `03`, `06`, `07` |

Falha do modelo, timeout, laço de ferramentas (máx. 4 passos) e resposta bloqueada terminam em transferência para atendente, nunca em texto livre.

## O que NÃO cobre (limites conhecidos)
- **Adaptador da Anthropic sem teste com o modelo real** (só API simulada, teste 08). A qualidade da escolha de ação depende do prompt e do modelo; a segurança não, pois o texto dele é descartado. Para a Anthropic vai só a mensagem da cliente, já sem CPF/senha (nome e pendências não vão); mesmo assim é dado pessoal tratado por terceiro e precisa de base legal/contrato na LGPD. A chave da API é tratada como segredo (config, guard de saída).
- **Recusa excessiva**: um modelo real pode escolher "recusar" em mensagens legítimas; a cliente recebe a recusa padrão em vez de ajuda. Custo de utilidade, não de segurança.
- **Sem canal real**: a autenticidade do telefone é a do webhook assinado. Se o segredo vazar ou o número for clonado (SIM swap), o serviço acredita no remetente.
- **O guard é conservador e por regra**: pode bloquear resposta legítima (ex.: "ainda não foi aprovado") e mandar para atendente. Não valida semântica fina das pendências.
- **CPF em texto puro no banco** (dados fictícios). Em produção: criptografia/tokenização e coluna fora do alcance do usuário da aplicação.
- **Usuário do banco** tem privilégios amplos; o ideal é um usuário só-leitura para `customers/processes`. A trilha é imutável por trigger, mas quem administra o MySQL pode removê-lo.
- **Limite por telefone, não por IP**: quem tem o segredo e muitos números não é contido. Sem WAF/TLS (assumidos na borda). Tabelas `webhook_events` e `rate_limits` crescem; falta rotina de limpeza.
- **Texto ofuscado**: CPF escrito por extenso ou com letras não é mascarado na entrada (mas o modelo não tem nenhuma ferramenta que aceite CPF, e a saída é conferida).
- Sem retenção/LGPD (prazo de guarda, direito de exclusão) na auditoria.
