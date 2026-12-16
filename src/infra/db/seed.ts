import { SEED_CUSTOMERS, type SeedCustomer } from './seedData.js';
import type { Pool } from './pool.js';

export async function seedDatabase(pool: Pool): Promise<void> {
  for (const c of Object.values<SeedCustomer>(SEED_CUSTOMERS)) {
    await pool.query(
      `INSERT INTO customers (name, phone, cpf) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      [c.name, c.phone, c.cpf],
    );
    await pool.query(
      `INSERT INTO processes (customer_id, stage, last_movement_at, pending_items)
       SELECT id, ?, ?, ? FROM customers WHERE phone = ?
       ON DUPLICATE KEY UPDATE stage = VALUES(stage), last_movement_at = VALUES(last_movement_at),
                               pending_items = VALUES(pending_items)`,
      [c.stage, c.lastMovement, JSON.stringify(c.pendingItems), c.phone],
    );
  }
}
