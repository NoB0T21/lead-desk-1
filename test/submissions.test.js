import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { startTestServer } from './helpers.js';

test('concurrent requests with the same submission_id create one lead and one email', async () => {
  const t = await startTestServer();
  try {
    const payload = {
      name: 'Repeat User',
      email: 'repeat@mail.example',
      message: 'Please call me',
      submission_id: 'sub-123',
    };

    const [r1, r2] = await Promise.all([
      t.request('/api/leads', { method: 'POST', body: payload }),
      t.request('/api/leads', { method: 'POST', body: payload }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 201]);
    assert.equal(r1.body.id, r2.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  } finally {
    await t.close();
  }
});

test('empty submission_id is treated as NULL so separate submissions are saved', async () => {
  const t = await startTestServer();
  try {
    const r1 = await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'One', email: 'one@mail.example', message: 'Hi', submission_id: '' },
    });
    const r2 = await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'Two', email: 'two@mail.example', message: 'Hi', submission_id: '   ' },
    });

    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.notEqual(r1.body.id, r2.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 2);
  } finally {
    await t.close();
  }
});

test('POST /api/leads still returns 201 if sending the thank-you email fails', async () => {
  const db = openDb(':memory:');
  migrate(db);
  const failingMailer = {
    async send() {
      throw new Error('SMTP down');
    },
  };
  const app = createApp({ db, mailer: failingMailer });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/leads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Saved Lead',
        email: 'saved@mail.example',
        message: 'Hello',
        submission_id: 'sub-email-fail',
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.ok(body.id);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
