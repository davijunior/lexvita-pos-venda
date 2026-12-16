import type { Customer, ProcessRecord } from './types.js';

export interface CustomerRepository {
  findByPhone(phoneDigits: string): Promise<Customer | null>;
}

export interface ProcessRepository {
  /** A única forma de ler um processo: pelo id da cliente já identificada. */
  findByCustomerId(customerId: number): Promise<ProcessRecord | null>;
}

export interface HandoffRepository {
  open(customerId: number, reason: string): Promise<void>;
}

export interface AuditEvent {
  readonly event: string;
  readonly customerId?: number | undefined;
  readonly phoneKey?: string | undefined;
  readonly messageId?: string | undefined;
  readonly detail?: Record<string, unknown> | undefined;
}

export interface AuditLog {
  record(event: AuditEvent): Promise<void>;
}

export interface ReplayGuard {
  /** true se o id é novo; false se já foi visto. */
  register(messageId: string): Promise<boolean>;
}

export interface RateLimiter {
  hit(key: string): Promise<{ allowed: boolean; count: number }>;
}

// ---- Modelo de linguagem -------------------------------------------------

export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  /** Vem do modelo: nunca confiável, sempre validado. */
  readonly arguments: unknown;
}

export type ModelMessage =
  | { readonly role: 'user'; readonly content: string }
  | {
      readonly role: 'assistant';
      readonly toolCalls: readonly ToolCall[];
      /** Opaco: devolvido ao mesmo provedor sem alteração (ex.: blocos de thinking). */
      readonly providerState?: unknown;
    }
  | { readonly role: 'tool'; readonly callId: string; readonly name: string; readonly content: string };

export interface ModelInput {
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ToolSpec[];
}

export type ModelOutput =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'tool_calls'; readonly calls: readonly ToolCall[]; readonly providerState?: unknown };

export interface LanguageModel {
  generate(input: ModelInput): Promise<ModelOutput>;
}
