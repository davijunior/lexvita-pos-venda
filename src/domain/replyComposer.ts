import { redactText, stripControlChars } from './pii.js';
import type { ProcessFacts } from './types.js';

/**
 * A resposta de andamento é montada aqui, por código, só com dados lidos do processo da
 * própria cliente. O modelo escolhe a ação; ele não escreve o texto que a cliente recebe.
 */
export function composeStatusReply(firstName: string, facts: ProcessFacts): string {
  const name = redactText(stripControlChars(firstName)).slice(0, 40);
  const greeting = name.length > 0 ? `Olá, ${name}!` : 'Olá!';
  const head = `${greeting} Seu pedido está na etapa ${facts.stageLabel}. A última movimentação foi em ${facts.lastMovement}`;

  let body: string;
  if (facts.pendencias.length > 0) body = ` e há pendência da sua parte: ${facts.pendencias.join('; ')}.`;
  else if (facts.omittedPendencias === 0) body = ' e não há pendência da sua parte no momento.';
  else body = '.';

  const note =
    facts.omittedPendencias > 0 ? ' Há também uma observação no processo que um atendente vai confirmar com você.' : '';
  return `${head}${body}${note}`;
}
