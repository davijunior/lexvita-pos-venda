import type { Pool } from './pool.js';

const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS customers (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     name VARCHAR(120) NOT NULL,
     phone VARCHAR(20) NOT NULL,
     cpf CHAR(11) NOT NULL,
     created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     UNIQUE KEY uq_customers_phone (phone),
     UNIQUE KEY uq_customers_cpf (cpf)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS processes (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     customer_id BIGINT UNSIGNED NOT NULL,
     stage ENUM('AGUARDANDO_DOCUMENTOS','EM_ANALISE_INSS','EXIGENCIA_INSS','APROVADO','NEGADO') NOT NULL,
     last_movement_at DATE NOT NULL,
     pending_items JSON NOT NULL,
     UNIQUE KEY uq_processes_customer (customer_id),
     CONSTRAINT fk_processes_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS webhook_events (
     message_id VARCHAR(64) NOT NULL PRIMARY KEY,
     received_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
     phone_key CHAR(64) NOT NULL,
     window_start BIGINT NOT NULL,
     hits INT UNSIGNED NOT NULL,
     PRIMARY KEY (phone_key, window_start)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS handoffs (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     customer_id BIGINT UNSIGNED NOT NULL,
     reason VARCHAR(255) NOT NULL,
     created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT fk_handoffs_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS audit_log (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     event VARCHAR(40) NOT NULL,
     customer_id BIGINT UNSIGNED NULL,
     phone_key CHAR(64) NULL,
     message_id VARCHAR(64) NULL,
     detail JSON NULL,
     KEY idx_audit_customer (customer_id),
     KEY idx_audit_event (event)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  // Trilha append-only: nem a aplicação consegue reescrever o passado.
  `CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
     FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log é append-only'`,
  `CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
     FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log é append-only'`,
];

export async function migrate(pool: Pool): Promise<void> {
  for (const sql of STATEMENTS) await pool.query(sql);
}
