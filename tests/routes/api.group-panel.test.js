'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createGroupPanelRouter } = require('../../src/routes/api/group-panel');
const { createGroupPanelAccess } = require('../../src/services/tico-group-panel-access');
const { parseConfigPatch, createGroupPanelConfig } = require('../../src/services/tico-group-panel-config');
const { obterEventosAuditoria } = require('../../src/services/tico-security/anti-link-audit-query');

const a = '5511000000001@s.whatsapp.net';
const b = '5511000000002@s.whatsapp.net';
const bot = '5511000000003@s.whatsapp.net';
const member = '5511000000004@s.whatsapp.net';
const A = '12345@g.us', B = '67890@g.us';
const metadataA = { id: A, subject: 'Alpha', participants: [
  { id: a, admin: 'superadmin' }, { id: bot, admin: 'admin' }, { id: member },
] };
const metadataB = { id: B, subject: 'Beta', participants: [{ id: b, admin: 'superadmin' }, { id: bot, admin: 'admin' }, { id: a }] };
function chain(value) { return { select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value }; }
function fixture() {
  const current = { [A]: structuredClone(metadataA), [B]: structuredClone(metadataB) };
  const cfg = { [A]: {}, [B]: {} };
  let result = [{ status: '200', jid: member }], calls = [];
  const logFilters = [];
  const sock = { user: { id: bot }, groupMetadata: async jid => current[jid],
    groupFetchAllParticipating: async () => ({ [A]: metadataA, [B]: metadataB }),
    groupParticipantsUpdate: async (...args) => { calls.push(args); return result; } };
  const models = { GrupoConfig: { findOne: ({ idGrupo }) => chain(cfg[idGrupo]),
    findOneAndUpdate: async ({ idGrupo }, { $set }) => Object.assign(cfg[idGrupo], $set) },
    CarteiraGrupo: { updateMany: async () => ({}) }, BotLog: { create: async () => ({}),
      aggregate: async pipeline => { logFilters.push(pipeline[0].$match); return []; },
      find: filter => { logFilters.push(filter); return chain([]); } } };
  const Usuario = { findOne: ({ idWhatsApp }) => chain({ idWhatsApp, username: 'teste', passwordHash: 'hash', tokenVersion: 1 }),
    find: () => chain([{ idWhatsApp: member, displayName: 'Pessoa Teste' }]) };
  return { current, cfg, sock, models, Usuario, calls, logFilters, setResult: value => { result = value; } };
}
async function serve(t, f) {
  const app = express(); app.use(express.json());
  const auth = (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.sendStatus(401);
    req.user = { idWhatsApp: a, tokenVersion: 1, ...(token === 'profile' ? { tokenType: 'profile' } : {}) };
    next();
  };
  app.use('/api/group-panel', createGroupPanelRouter({ auth, getBotSock: () => f.sock,
    models: f.models, Usuario: f.Usuario, getJwtSecret: () => 'test-secret',
    helpers: { getGroupAccessStatus: async () => f.plan || 'full', config: { savePrefix: async (jid, value) => { f.cfg[jid].prefixo = value; }, invalidate: () => {},
      resetRateLimits: () => {}, syncActivity: async () => {} } } }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return async (path, { method = 'GET', body, token = 'member' } = {}) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/group-panel' + path, {
      method, headers: { Authorization: token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json().catch(() => null), cache: res.headers.get('cache-control') };
  };
}
test('discovery and direct access require live group role; demoted user loses access', async t => {
  const f = fixture(), req = await serve(t, f);
  const groups = await req('/groups');
  assert.equal(groups.status, 200);
  assert.deepEqual(groups.data.groups.map(g => g.id), [A]);
  assert.equal(groups.cache, 'private, no-store');
  assert.equal((await req('/groups/' + B + '/overview')).status, 403);
  f.current[A].participants[0].admin = null;
  assert.equal((await req('/groups/' + A + '/overview')).status, 403);
  assert.deepEqual((await req('/groups')).data.groups, []);
});
test('magic profile session cannot administer and request fields cannot grant privilege', async t => {
  const f = fixture(), req = await serve(t, f);
  assert.equal((await req('/groups/' + A + '/overview', { token: 'profile' })).status, 403);
  assert.equal((await req('/groups/' + A + '/config', { method: 'PATCH', body: { planoAcessoManual: 'vip' } })).status, 400);
  assert.equal((await req('/groups/' + B + '/config', { method: 'PATCH', body: { antiLink: true, idGrupo: A } })).status, 403);
  assert.equal(f.cfg[B].antiLink, undefined);
});
test('group moderator has read access but cannot configure', async t => {
  const f = fixture(); f.current[A].participants[0].admin = null; f.cfg[A].moderadores = [a];
  const req = await serve(t, f);
  const result = await req('/groups/' + A + '/overview');
  assert.equal(result.data.role, 'moderator'); assert.equal(result.data.canConfigure, false);
  assert.equal((await req('/groups/' + A + '/config', { method: 'PATCH', body: { antiLink: true } })).status, 403);
});
test('config writes are scoped and prefix uses canonical setter', async t => {
  const f = fixture(), req = await serve(t, f);
  assert.equal((await req('/groups/' + A + '/config', { method: 'PATCH', body: { antiLink: true, antiLinkMode: 'ban' } })).status, 200);
  assert.equal(f.cfg[A].antiLink, true); assert.equal(f.cfg[B].antiLink, undefined);
  assert.equal((await req('/groups/' + A + '/config', { method: 'PATCH', body: { prefixo: '#' } })).status, 200);
  assert.equal(f.cfg[A].prefixo, '#');
  const welcome = await req('/groups/' + A + '/config', { method: 'PATCH', body: { boasVindasModo: 'foto' } });
  assert.equal(welcome.status, 200); assert.equal(welcome.data.config.boasVindasModo, 'foto');
  assert.equal(f.cfg[A].boasVindasFotoAtivo, true); assert.equal(f.cfg[A].boasVindasTextoAtivo, false);
  await req('/groups/' + A + '/config', { method: 'PATCH', body: { boasVindasModo: 'off' } });
  assert.equal(f.cfg[A].boasVindas, false);
});
test('limited plan does not bypass paid commands; prefix remains available', async t => {
  const f = fixture(); f.plan = 'limited'; const req = await serve(t, f);
  assert.equal((await req('/groups/' + A + '/config', { method: 'PATCH', body: { antiLink: true } })).status, 403);
  assert.equal((await req('/groups/' + A + '/config', { method: 'PATCH', body: { prefixo: '#' } })).status, 200);
  const list = await req('/groups/' + A + '/members');
  assert.ok(list.data.members.every(p => p.canRemove === false));
});
test('removal uses opaque group-scoped reference, protects admins, and verifies WhatsApp status', async t => {
  const f = fixture(), req = await serve(t, f);
  const list = await req('/groups/' + A + '/members');
  const target = list.data.members.find(p => p.name === 'Pessoa Teste');
  assert.ok(target?.canRemove); assert.equal(target.ref.includes(member), false);
  const path = '/groups/' + A + '/members/' + target.ref + '/remove';
  f.setResult([{ status: '403', jid: member }]);
  assert.equal((await req(path, { method: 'POST' })).status, 409);
  f.setResult([{ status: '200', jid: member }]);
  assert.equal((await req(path, { method: 'POST' })).status, 200);
  assert.deepEqual(f.calls[1], [A, [member], 'remove']);
  f.current[A].participants[2].admin = 'admin';
  assert.equal((await req(path, { method: 'POST' })).status, 403);
});
test('unavailable and ambiguous metadata fail closed rather than using discovery cache', async () => {
  const f = fixture();
  const service = createGroupPanelAccess({ getBotSock: () => f.sock, loadConfig: async () => ({}) });
  f.sock.groupMetadata = async () => { throw new Error('offline'); };
  await assert.rejects(service.authorize(a, A), { status: 503 });
  f.sock.groupMetadata = async () => ({ ...metadataA, participants: [...metadataA.participants, { id: a }] });
  await assert.rejects(service.authorize(a, A), { status: 403 });
});
test('PN/LID metadata supports a verified pair but an ambiguous owner alias never elevates a member', async () => {
  const f = fixture();
  const service = createGroupPanelAccess({ getBotSock: () => f.sock, loadConfig: async () => ({}) });
  const lid = '123456789012@lid';
  f.current[A].participants[0] = { id: lid, phoneNumber: a, admin: 'superadmin' };
  assert.equal((await service.authorize(a, A)).role, 'owner');
  f.current[A].owner = a;
  f.current[A].participants[0].admin = null;
  f.current[A].participants.push({ id: '123456789013@lid', phoneNumber: a });
  await assert.rejects(service.authorize(lid, A), { status: 403 });
});
test('configuration validates all fields prior to writing', () => {
  assert.deepEqual(parseConfigPatch({ antiPalavrasProibidas: ['Palavra', 'palavra'] }), { antiPalavrasProibidas: ['palavra'] });
  for (const invalid of [{ prefixo: 'a' }, { antiLink: 'true' }, { antiLinkMode: 'foo' }, { botAtivo: false }, { prefixo: '!', xpAtivo: true }, { atividadeMinimaSemanal: 0 }]) {
    assert.throws(() => parseConfigPatch(invalid), { status: 400 });
  }
});
test('audit list overrides a client-supplied group, including the web action history', async t => {
  const f = fixture(), req = await serve(t, f);
  const response = await req('/groups/' + A + '/audit?grupo=' + encodeURIComponent(B));
  assert.equal(response.status, 200); assert.equal(f.logFilters.length, 3);
  assert.ok(f.logFilters.every(filter => filter.grupo === A));
});
test('timeline filters by group in find AND count even with a known incident id', async () => {
  const filters = [];
  const logs = {
    find(filter) { filters.push(filter); return { select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => [] }; },
    countDocuments(filter) { filters.push(filter); return Promise.resolve(0); },
  };
  // The audit identifier is validated by the existing query helper.
  const { INCIDENT_ID_RE } = require('../../src/services/tico-security/anti-link-audit-query');
  const candidates = ['al-' + 'a'.repeat(61)];
  const incident = candidates.find(x => INCIDENT_ID_RE.test(x));
  assert.ok(incident, 'provide a valid incident identifier');
  await obterEventosAuditoria(logs, { grupo: A, incidenteId: incident });
  assert.equal(filters.length, 2);
  assert.ok(filters.every(filter => filter.grupo === A));
});
