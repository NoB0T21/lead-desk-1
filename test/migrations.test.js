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

test('migrating a database with duplicate submission_ids clears later duplicates and enforces uniqueness', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'lead-desk-mig-dup-'));
  try {
    for (const file of [
      '001_init.sql',
      '002_notes.sql',
      '003_notes_content.sql',
      '004_notes_lead_index.sql',
      '005_backfill_notes_content.sql',
    ]) {
      copyFileSync(join(REAL_MIGRATIONS, file), join(tmpDir, file));
    }

    const db = openDb(':memory:');
    migrate(db, tmpDir);

    const insert = db.prepare('INSERT INTO leads (name, email, message, submission_id) VALUES (?, ?, ?, ?)');
    const first = Number(insert.run('First', 'first@mail.example', 'Hi', 'dup-1').lastInsertRowid);
    const second = Number(insert.run('Second', 'second@mail.example', 'Hi', 'dup-1').lastInsertRowid);

    migrate(db);

    const rows = db.prepare('SELECT id, submission_id FROM leads ORDER BY id').all().map((r) => ({ ...r }));
    assert.equal(rows.length, 2);
    assert.deepEqual(rows, [
      { id: first, submission_id: 'dup-1' },
      { id: second, submission_id: null },
    ]);

    assert.throws(() => {
      insert.run('Third', 'third@mail.example', 'Hi', 'dup-1');
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
