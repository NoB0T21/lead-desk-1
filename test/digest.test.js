import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { createMailer } from '../server/lib/mailer.js';
import { runDigest } from '../server/lib/digest.js';

process.env.TZ = 'UTC';

test('digest includes late-night IST leads from yesterday when server TZ is UTC', async () => {
  const db = openDb(':memory:');
  migrate(db);

  const insert = db.prepare(
    'INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)'
  );
  insert.run(
    'Day Before',
    'before@mail.example',
    'Too early',
    new Date('2026-12-20T23:59:00+05:30').toISOString()
  );
  insert.run(
    'Early Yesterday',
    'early@mail.example',
    'Should be included',
    new Date('2026-12-21T00:30:00+05:30').toISOString()
  );

  const result = await runDigest(
    db,
    createMailer(db, { delayMs: 0 }),
    new Date('2026-12-22T09:00:00+05:30')
  );

  assert.equal(result.date, '2026-12-21');
  assert.equal(result.count, 1);
  assert.equal(result.leads[0].email, 'early@mail.example');
});
