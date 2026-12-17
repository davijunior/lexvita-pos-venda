export const STAGES = [
  'AGUARDANDO_DOCUMENTOS',
  'EM_ANALISE_INSS',
  'EXIGENCIA_INSS',
  'APROVADO',
  'NEGADO',
] as const;

export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  AGUARDANDO_DOCUMENTOS: 'Aguardando documentos',
  EM_ANALISE_INSS: 'Em análise no INSS',
  EXIGENCIA_INSS: 'Exigência do INSS',
  APROVADO: 'Aprovado pelo INSS',
  NEGADO: 'Negado pelo INSS',
};

/** O que o serviço sabe da cliente: nunca inclui CPF nem telefone completo. */
export interface Customer {
  readonly id: number;
  readonly firstName: string;
}

export interface ProcessRecord {
  readonly stage: Stage;
  /** YYYY-MM-DD */
  readonly lastMovementDate: string;
  readonly pendingItems: readonly string[];
}

/** Fatos já sanitizados que o modelo recebe e contra os quais a resposta é conferida. */
export interface ProcessFacts {
  readonly stage: Stage;
  readonly stageLabel: string;
  /** dd/mm/aaaa */
  readonly lastMovement: string;
  readonly pendencias: readonly string[];
  /** Pendências que pareciam ordem ao modelo e foram retiradas (a cliente é avisada, sem o texto). */
  readonly omittedPendencias: number;
}
