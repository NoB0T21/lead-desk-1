import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('health check responds', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  await t.close();
});

test('enquiry form creates a lead and sends a thank-you email', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/leads', {
    method: 'POST',
    body: { name: 'Test Person', email: 'test@mail.example', message: 'Hello' },
  });
  assert.equal(res.status, 201);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  await t.close();
});

test('enquiry form rejects a missing email', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/leads', { method: 'POST', body: { name: 'A', message: 'Hi' } });
  assert.equal(res.status, 400);
  await t.close();
});

test('admin can list leads', async () => {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  await t.request('/api/leads', { method: 'POST', body: { name: 'A', email: 'a@mail.example', message: 'Hi' } });
  const res = await t.request('/api/leads', { userId: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  await t.close();
});

function countQueries(db) {
  let count = 0;
  const origPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    for (const method of ['get', 'all', 'run']) {
      const orig = stmt[method].bind(stmt);
      stmt[method] = (...args) => {
        count += 1;
        return orig(...args);
      };
    }
    return stmt;
  };
  return {
    reset() {
      count = 0;
    },
    get count() {
      return count;
    },
  };
}

test('GET /api/leads runs the same number of queries for 1 lead and 50 leads', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    const insertLead = t.db.prepare(
      'INSERT INTO leads (name, email, message, owner_id) VALUES (?, ?, ?, ?)'
    );
    const insertNote = t.db.prepare(
      'INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)'
    );

    const first = insertLead.run('Lead 1', 'lead1@mail.example', 'Hello', 1);
    insertNote.run(Number(first.lastInsertRowid), 1, 'First note', 'First note');

    const counter = countQueries(t.db);

    counter.reset();
    const res1 = await t.request('/api/leads', { userId: 1 });
    const queriesFor1 = counter.count;
    assert.equal(res1.status, 200);
    assert.equal(res1.body.length, 1);
    assert.equal(res1.body[0].owner_name, 'User 1');
    assert.equal(res1.body[0].notes_count, 1);

    for (let i = 2; i <= 50; i += 1) {
      insertLead.run(`Lead ${i}`, `lead${i}@mail.example`, 'Hello', i % 2 === 0 ? 1 : null);
    }

    counter.reset();
    const res50 = await t.request('/api/leads', { userId: 1 });
    const queriesFor50 = counter.count;
    assert.equal(res50.status, 200);
    assert.equal(res50.body.length, 50);
    assert.equal(queriesFor50, queriesFor1);
  } finally {
    await t.close();
  }
});
