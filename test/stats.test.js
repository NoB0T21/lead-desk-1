import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { startTestServer } from './helpers.js';

process.env.TZ = 'UTC';

test('stats count is shared across app instances using the same database', async () => {
  const db = openDb(':memory:');
  migrate(db);

  const a = await startTestServer({ db });
  const b = await startTestServer({ db });
  try {
    const created = await a.request('/api/leads', {
      method: 'POST',
      body: { name: 'Shared Lead', email: 'shared@mail.example', message: 'Hello' },
    });
    assert.equal(created.status, 201);

    const stats = await b.request('/api/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.leadsToday, 1);
  } finally {
    await a.close();
    await b.close();
  }
});

test('stats counts only leads created since IST midnight', async () => {
  const db = openDb(':memory:');
  migrate(db);

  const insert = db.prepare(
    'INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)'
  );
  insert.run(
    'Yesterday IST',
    'yesterday@mail.example',
    'Before midnight',
    new Date('2026-12-21T23:59:59.000+05:30').toISOString()
  );
  insert.run(
    'Today IST',
    'today@mail.example',
    'After midnight',
    new Date('2026-12-22T00:30:00.000+05:30').toISOString()
  );

  // 01:00 IST on 2026-12-22 is 19:30 UTC on 2026-12-21
  const t = await startTestServer({
    db,
    clock: () => new Date('2026-12-22T01:00:00.000+05:30'),
  });
  try {
    const stats = await t.request('/api/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.leadsToday, 1);
  } finally {
    await t.close();
  }
});
