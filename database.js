const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'commission.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS sale_records (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    role        TEXT NOT NULL,
    month       TEXT NOT NULL,
    total_sales INTEGER NOT NULL DEFAULT 0,
    commission  INTEGER NOT NULL DEFAULT 0,
    items_json  TEXT NOT NULL DEFAULT '[]',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sale_items (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id     INTEGER NOT NULL REFERENCES sale_records(id) ON DELETE CASCADE,
    customer_name TEXT,
    product       TEXT,
    amount        INTEGER NOT NULL DEFAULT 0,
    quantity      INTEGER NOT NULL DEFAULT 1
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_role_month ON sale_records(role, month);
`);

// Safe migration: add qt column if it doesn't exist yet
try { db.exec("ALTER TABLE sale_items ADD COLUMN qt TEXT DEFAULT ''"); } catch (_) {}

// --- Commission calculation helpers ---

function calcExecCommission(totalSales) {
  if (totalSales <= 0) return 0;
  let commission = 0;
  const t1 = Math.min(totalSales, 800000);
  commission += t1 * 0.005;
  if (totalSales > 800000) {
    commission += Math.min(totalSales - 800000, 700000) * 0.01;
  }
  if (totalSales > 1500000) {
    commission += (totalSales - 1500000) * 0.02;
  }
  return Math.round(commission);
}

function calcSupCommission(totalSales) {
  if (totalSales <= 0) return 0;
  let commission = 0;
  const t1 = Math.min(totalSales, 1500000);
  commission += t1 * 0.005;
  if (totalSales > 1500000) {
    commission += Math.min(totalSales - 1500000, 1000000) * 0.01;
  }
  if (totalSales > 2500000) {
    commission += (totalSales - 2500000) * 0.02;
  }
  return Math.round(commission);
}

function calcTeamOverride(teamTotal) {
  if (teamTotal < 3200000) return { commission: 0, rate: 0, tier: 'none' };
  if (teamTotal <= 4000000) return { commission: Math.round(teamTotal * 0.005), rate: 0.005, tier: '80-100%' };
  if (teamTotal <= 5200000) return { commission: Math.round(teamTotal * 0.007), rate: 0.007, tier: '100-130%' };
  return { commission: Math.round(teamTotal * 0.01), rate: 0.01, tier: '130%+' };
}

function calcCoordinatorBonus(execSales, supSales) {
  let bonus = 0;
  if (execSales >= 1500000) bonus += 1500;
  if (supSales >= 2500000) bonus += 1500;
  return bonus;
}

// --- DB query helpers ---

function upsertRecord({ role, month, total_sales, commission, items_json }) {
  const existing = db.prepare('SELECT id FROM sale_records WHERE role=? AND month=?').get(role, month);
  if (existing) {
    db.prepare(
      `UPDATE sale_records SET total_sales=?, commission=?, items_json=?, updated_at=datetime('now') WHERE id=?`
    ).run(total_sales, commission, items_json, existing.id);
    db.prepare('DELETE FROM sale_items WHERE record_id=?').run(existing.id);
    return Number(existing.id);
  } else {
    const stmt = db.prepare(
      'INSERT INTO sale_records (role, month, total_sales, commission, items_json) VALUES (?, ?, ?, ?, ?)'
    );
    const info = stmt.run(role, month, total_sales, commission, items_json);
    return Number(info.lastInsertRowid);
  }
}

function insertItems(recordId, items) {
  const stmt = db.prepare(
    'INSERT INTO sale_items (record_id, customer_name, product, qt, amount, quantity) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const item of items) {
    stmt.run(recordId, item.customer_name || '', item.product || '', item.qt || '', Number(item.amount) || 0, Number(item.quantity) || 1);
  }
}

function getAllRecords() {
  return db.prepare('SELECT * FROM sale_records ORDER BY month DESC, created_at DESC').all();
}

function getRecord(id) {
  const record = db.prepare('SELECT * FROM sale_records WHERE id=?').get(id);
  if (!record) return null;
  const items = db.prepare('SELECT * FROM sale_items WHERE record_id=? ORDER BY id').all(id);
  return { ...record, items };
}

function deleteRecord(id) {
  return db.prepare('DELETE FROM sale_records WHERE id=?').run(id);
}

function getSummary() {
  const total = db.prepare('SELECT COALESCE(SUM(commission),0) as total FROM sale_records').get();
  const count = db.prepare('SELECT COUNT(*) as count FROM sale_records').get();
  const bestExec = db.prepare(
    "SELECT month, total_sales, commission FROM sale_records WHERE role='exec' ORDER BY total_sales DESC LIMIT 1"
  ).get();
  const bestSup = db.prepare(
    "SELECT month, total_sales, commission FROM sale_records WHERE role='sup' ORDER BY total_sales DESC LIMIT 1"
  ).get();
  const recent8 = db.prepare(
    'SELECT id, role, month, total_sales, commission FROM sale_records ORDER BY month DESC, created_at DESC LIMIT 8'
  ).all();
  return {
    totalCommission: Number(total.total),
    recordCount: Number(count.count),
    bestExec: bestExec || null,
    bestSup: bestSup || null,
    recent8
  };
}

module.exports = {
  calcExecCommission,
  calcSupCommission,
  calcTeamOverride,
  calcCoordinatorBonus,
  upsertRecord,
  insertItems,
  getAllRecords,
  getRecord,
  deleteRecord,
  getSummary
};
