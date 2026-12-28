'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const executable = process.env.TICO_TEST_MONGOD || 'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';

test('suporte unificado em MongoDB temporário', { skip: !fs.existsSync(executable) }, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-test-support-'));
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const mongo = spawn(executable, ['--dbpath', folder, '--bind_ip', '127.0.0.1', '--port', String(port)],
    { windowsHide: true, stdio: 'ignore' });
  t.after(async () => {
    await mongoose.disconnect();
    if (mongo.exitCode === null) {
      const exited = once(mongo, 'exit');
      mongo.kill();
      await exited;
    }
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 4 });
  });
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/isolated_support', { serverSelectionTimeoutMS: 15000 });
  process.env.JWT_SECRET = require('node:crypto').randomUUID();
  const alice = '15550000001@s.whatsapp.net';
  const bob = '15550000002@s.whatsapp.net';
  // A conta administrativa web pode usar LID, sem vínculo com o telefone de cobrança.
  const billingRecipient = '15550000003@s.whatsapp.net';
  const owner = '123456789012346@lid';
  const lid = '123456789012345@lid';
  const config = require('../../src/handlers/financeiro/cobranca/config');
  config.ADMIN_JID = billingRecipient;
  process.env.TICO_SUPPORT_OWNER_JID = owner;
  delete process.env.TICO_SECONDARY_MONGO_URI;
  const { Ticket } = require('../../src/models/billing/TicoVip');
  const Usuario = require('../../src/models/Usuario');
  const Notification = require('../../src/models/Notification');
  const { Subscription } = require('../../src/models/billing/TicoBilling');
  const { handleBillingMessage } = require('../../src/handlers/financeiro/cobranca/comandos');
  const app = express();
  app.use(express.json());
  app.use('/api', require('../../src/routes/api'));
  await Ticket.init();
  await Usuario.collection.insertMany([alice, bob, owner, billingRecipient].map((idWhatsApp, i) => ({
    idWhatsApp, username: 'demo' + i, passwordHash: 'test', role: i >= 2 ? 'admin' : 'user', tokenVersion: 0,
  })));
  await require('../../src/models/LidMapping').create({ pn: alice, lid, source: 'group_metadata' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  async function api(idWhatsApp, route, body, status = 200, tokenType = idWhatsApp === owner ? 'admin-session' : undefined) {
    const token = jwt.sign({ idWhatsApp, tokenType, tokenVersion: 0, sessionId: 'mock' }, process.env.JWT_SECRET);
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } });
    const data = await response.json();
    assert.equal(response.status, status, route + ' ' + data.error);
    return data;
  }
  async function command(caption) {
    const messages = [];
    const sock = { sendMessage: async (jid, payload) => {
      if (jid === billingRecipient) throw new Error('offline');
      messages.push(payload.text);
    } };
    await handleBillingMessage(sock, { pushName: 'Teste' }, { caption, senderJid: lid, jid: lid, isPrivate: true, prefixes: ['!'] });
    return messages.at(-1);
  }
  const create = { message: 'Não consigo abrir o menu', category: 'bug', priority: 'vip', ownerJid: bob };
  await t.test('sessões e permissões de gestão', async () => {
    await api(alice, '/support', null, 403, 'profile');
    await api(owner, '/support', null, 403);
    await api(bob, '/admin/support', null, 401, 'admin-session');
    await api(alice, '/admin/support', null, 401);
    await api(owner, '/admin/verify');
    await api(billingRecipient, '/admin/verify', null, 200, 'admin-session');
    await api(billingRecipient, '/admin/support', null, 403, 'admin-session');
    await api(billingRecipient, '/admin/support/VIP-12345678', null, 403, 'admin-session');
    await api(billingRecipient, '/admin/support/VIP-12345678', { action: 'closed' }, 403, 'admin-session');
    await api(owner, '/admin/support?q=&category=&status=&priority=&days=&order=priority&page=1');
    await Usuario.updateOne({ idWhatsApp: owner }, { $set: { banido: true } });
    try { await api(owner, '/admin/support', null, 401); }
    finally { await Usuario.updateOne({ idWhatsApp: owner }, { $set: { banido: false } }); }
  });
  await t.test('comando gratuito, vínculo verificado e visibilidade no site e Admin', async () => {
    assert.match(await command('!suporte Ajuda com a minha conta'), /VIP-[A-F0-9]{8}/);
    const first = (await api(alice, '/support')).rows[0];
    assert.equal(first.priority, 'normal');
    assert.equal((await api(owner, '/admin/support')).rows[0].ticketId, first.ticketId);
    assert.match(await command('!sugerir Mais opções de busca'), /REGISTRADO/);
    assert.match(await command('!avaliar 5'), /REGISTRADO/);
  });
  await t.test('duplo envio, isolamento, resposta e resolução', async () => {
    const results = await Promise.all([api(alice, '/support', create), api(alice, '/support', create)]);
    const id = results[0].ticket.ticketId;
    assert.equal(results[1].ticket.ticketId, id);
    assert.equal(results[0].ticket.priority, 'normal');
    assert.equal(await Ticket.countDocuments({ category: 'bug' }), 1);
    await api(bob, '/support/' + id, null, 404);
    await api(bob, '/support/' + id, { action: 'reply', message: 'Teste' }, 409);
    await api(alice, '/support/' + id, { action: 'resolved' }, 400);
    const restore = Notification.create;
    Notification.create = async () => { throw new Error('offline'); };
    try {
      await api(owner, '/admin/support/' + id, { action: 'waiting', message: 'Qual versão?' });
    } finally { Notification.create = restore; }
    assert.match(await command('!chamado ' + id), /Qual versão/);
    assert.match(await command('!responderchamado ' + id + ' Versão 2'), /REGISTRADA/);
    const result = await api(owner, '/admin/support/' + id, { action: 'resolved' });
    assert.equal(result.history.length, 3);
    assert.equal(result.status, 'resolved');
    await api(alice, '/support/' + id, { action: 'reply', message: 'Nova resposta' }, 409);
    assert.equal((await api(alice, '/support/' + id)).history[0].actor, undefined);
    assert.equal((await api(owner, '/admin/support/' + id, { action: 'closed' })).status, 'closed');
    await api(owner, '/admin/support/' + id, { action: 'review' }, 409);
  });
  await t.test('validação, limite e grupo autorizado', async () => {
    for (const invalid of [{ message: '' }, { message: 'a'.repeat(2001) }, { category: 'avaliacao', rating: 6 }, { category: 'outro' }])
      await api(alice, '/support', { ...create, ...invalid }, 400);
    await api(alice, '/support/abc', null, 400);
    await api(alice, '/support?page=-1', null, 400);
    await api(alice, '/support', { ...create, relatedGroup: '123@g.us' }, 403);
    await api(alice, '/support', { ...create, subject: 'Outro assunto' });
    await api(alice, '/support', { ...create, subject: 'Limite' }, 429);
    await Subscription.collection.insertOne({ ownerJid: bob, groupId: '123@g.us', plan: 'support', status: 'active', expiresAt: new Date(Date.now() + 60000) });
    const result = await api(bob, '/support', { ...create, relatedGroup: '123@g.us' });
    assert.equal(result.ticket.priority, 'vip');
    assert.equal((await api(bob, '/support/groups'))[0].id, '123@g.us');
    assert.equal((await api(owner, '/admin/support?q=demo1')).total, 1);
  });
  await t.test('legado VIP por LID e filtros', async () => {
    await Ticket.collection.insertOne({ ownerJid: lid, ticketId: 'VIP-12345678', message: 'Anterior', status: 'resolved', createdAt: new Date() });
    const old = await api(alice, '/support/VIP-12345678');
    assert.equal(old.priority, 'vip');
    assert.equal(old.status, 'resolved');
    assert.equal((await api(owner, '/admin/support?priority=vip&status=resolved')).total, 1);
  });
});
