import mysql from 'mysql2/promise';
import type { Config } from '../../config.js';

export type Pool = mysql.Pool;

export function createPool(cfg: Config): Pool {
  return mysql.createPool({
    host: cfg.DB_HOST,
    port: cfg.DB_PORT,
    user: cfg.DB_USER,
    password: cfg.DB_PASSWORD,
    database: cfg.DB_NAME,
    connectionLimit: 10,
    dateStrings: true, // DATE vira 'YYYY-MM-DD', sem fuso
    charset: 'utf8mb4',
  });
}

export async function waitForDatabase(pool: Pool, attempts = 30, delayMs = 2000): Promise<void> {
  for (let i = 1; ; i += 1) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
