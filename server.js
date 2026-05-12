const express = require('express');
const cors = require('cors');
const path = require('path');
const {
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
} = require('./database');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// POST /api/records — save or upsert a monthly record
app.post('/api/records', (req, res) => {
  try {
    const { role, month, items = [], exec_sales, sup_sales } = req.body;

    if (!['exec', 'sup', 'team'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'Invalid month format (YYYY-MM)' });
    }

    let total_sales, commission, allItems;

    if (role === 'team') {
      const execSales = parseInt(exec_sales) || 0;
      const supSales = parseInt(sup_sales) || 0;
      const teamTotal = execSales + supSales;
      const override = calcTeamOverride(teamTotal);
      const coordBonus = calcCoordinatorBonus(execSales, supSales);
      total_sales = teamTotal;
      commission = override.commission + coordBonus;
      allItems = items;
    } else {
      const salesTotal = items.reduce((sum, it) => sum + (parseInt(it.amount) || 0) * (parseInt(it.quantity) || 1), 0);
      total_sales = salesTotal;
      commission = role === 'exec' ? calcExecCommission(salesTotal) : calcSupCommission(salesTotal);
      allItems = items;
    }

    const recordId = upsertRecord({
      role,
      month,
      total_sales,
      commission,
      items_json: JSON.stringify(allItems)
    });

    insertItems(recordId, allItems);

    const saved = getRecord(recordId);
    res.json({ success: true, record: saved });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/records — all records
app.get('/api/records', (req, res) => {
  try {
    res.json(getAllRecords());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/records/:id — one record with items
app.get('/api/records/:id', (req, res) => {
  try {
    const record = getRecord(parseInt(req.params.id));
    if (!record) return res.status(404).json({ error: 'Not found' });
    res.json(record);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/records/:id
app.delete('/api/records/:id', (req, res) => {
  try {
    const info = deleteRecord(parseInt(req.params.id));
    if (info.changes === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/summary
app.get('/api/summary', (req, res) => {
  try {
    res.json(getSummary());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`WAP Commission Calculator running at http://localhost:${PORT}`);
});
