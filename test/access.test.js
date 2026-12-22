import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('accounts manager cannot list, open, or add a note to a sales lead', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    addUser(t.db, { id: 2, role: 'manager', team: 'accounts' });

    const salesRes = await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'Sales Lead', email: 'sales@mail.example', message: 'Hi', team: 'sales' },
    });
    const accountsRes = await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'Accounts Lead', email: 'acct@mail.example', message: 'Hi', team: 'accounts' },
    });
    const salesId = salesRes.body.id;
    const accountsId = accountsRes.body.id;

    // Manager lists only their own team's leads
    const listRes = await t.request('/api/leads', { userId: 2 });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.length, 1);
    assert.equal(listRes.body[0].id, accountsId);

    // Manager cannot open sales lead
    const openSales = await t.request(`/api/leads/${salesId}`, { userId: 2 });
    assert.equal(openSales.status, 404);

    // Manager cannot add note to sales lead
    const noteSales = await t.request(`/api/leads/${salesId}/notes`, {
      method: 'POST',
      userId: 2,
      body: { text: 'Sneaky note' },
    });
    assert.equal(noteSales.status, 404);

    // Manager can open and add note to accounts lead
    const openAccounts = await t.request(`/api/leads/${accountsId}`, { userId: 2 });
    assert.equal(openAccounts.status, 200);
    const noteAccounts = await t.request(`/api/leads/${accountsId}/notes`, {
      method: 'POST',
      userId: 2,
      body: { text: 'Team note' },
    });
    assert.equal(noteAccounts.status, 201);

    // Admin still sees everything
    const adminList = await t.request('/api/leads', { userId: 1 });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.length, 2);
    assert.equal((await t.request(`/api/leads/${salesId}`, { userId: 1 })).status, 200);
    assert.equal((await t.request(`/api/leads/${accountsId}`, { userId: 1 })).status, 200);
  } finally {
    await t.close();
  }
});

test('member cannot open or add a note to a colleague lead by id', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 10, role: 'member', team: 'sales' });
    addUser(t.db, { id: 11, role: 'member', team: 'sales' });

    const info = t.db
      .prepare('INSERT INTO leads (name, email, message, team, owner_id) VALUES (?, ?, ?, ?, ?)')
      .run('Colleague Lead', 'colleague@mail.example', 'Hello', 'sales', 11);
    const colleagueLeadId = Number(info.lastInsertRowid);

    const openRes = await t.request(`/api/leads/${colleagueLeadId}`, { userId: 10 });
    assert.equal(openRes.status, 404);

    const noteRes = await t.request(`/api/leads/${colleagueLeadId}/notes`, {
      method: 'POST',
      userId: 10,
      body: { text: 'Should be blocked' },
    });
    assert.equal(noteRes.status, 404);
  } finally {
    await t.close();
  }
});
