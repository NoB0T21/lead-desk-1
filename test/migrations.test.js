import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';

const REAL_MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'server', 'migrations');

test('migrating an existing database backfills notes.content from notes.body', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'lead-desk-mig-'));
  try {
    copyFileSync(join(REAL_MIGRATIONS, '001_init.sql'), join(tmpDir, '001_init.sql'));
    copyFileSync(join(REAL_MIGRATIONS, '002_notes.sql'), join(tmpDir, '002_notes.sql'));

    const db = openDb(':memory:');
    migrate(db, tmpDir);

    db.prepare('INSERT INTO users (id, name, email, role, team) VALUES (?, ?, ?, ?, ?)').run(
      1,
      'User 1',
      'user1@test.example',
      'admin',
      'sales'
    );
    const leadInfo = db
      .prepare('INSERT INTO leads (name, email, message) VALUES (?, ?, ?)')
      .run('Lead 1', 'lead1@test.example', 'Hello');

    db.prepare('INSERT INTO notes (lead_id, author_id, body) VALUES (?, ?, ?)').run(
      Number(leadInfo.lastInsertRowid),
      1,
      'Existing note text'
    );

    migrate(db);

    const note = db.prepare('SELECT body, content FROM notes').get();
    assert.equal(note.content, note.body);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
