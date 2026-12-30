'use strict';
require('../helpers/group-moderation-store').install();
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
    helpers: { statistics:f.statistics,boardIdentity:f.boardIdentity,communityBoard:f.communityBoard,seasonIdentity:f.seasonIdentity,seasonService:f.seasonService,agendaIdentity:f.agendaIdentity,agendaBlocked:f.agendaBlocked,agendaEvents:f.agendaEvents,agendaPolls:f.agendaPolls,triggers: f.triggers, scheduleManager: f.scheduleManager, getGroupAccessStatus: async () => f.plan || 'full', config: { savePrefix: async (jid, value) => { f.cfg[jid].prefixo = value; }, invalidate: () => {},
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

test('automation uses existing config and requires fresh group and plan access', async t => {
  const f = fixture(); const calls = [];
  f.triggers = { list: async jid => { calls.push(jid); return [{ frase: 'Bom dia', resposta: 'Olá', criadoPor: a }]; },
    change: async (jid, data) => { calls.push([jid, data]); return { ok: true }; } };
  f.scheduleManager = () => null;
  const req = await serve(t, f);
  const path = '/groups/' + A;
  const result = await req(path + '/automation');
  assert.equal(result.status, 200); assert.deepEqual(result.data.triggers, [{ phrase: 'Bom dia', response: 'Olá' }]);
  assert.equal(result.data.scheduled.available, false);
  assert.equal((await req(path + '/config', { method: 'PATCH', body: { autoFecharAtivo: true, horaAbrir: '08:00', horaFechar: '08:00' } })).status, 400);
  const saved = await req(path + '/config', { method: 'PATCH', body: { autoFecharAtivo: true, horaAbrir: '08:00', horaFechar: '23:00' } });
  assert.equal(saved.status, 200); assert.equal(f.cfg[A].horaFechar, '23:00');
  const trigger = await req(path + '/triggers', { method: 'POST', body: { action: 'add', phrase: 'oi', response: 'olá' } });
  assert.equal(trigger.status, 200); assert.equal(calls[1][0], A); assert.equal(calls[1][1].actor, a);
  assert.equal((await req('/groups/' + B + '/triggers', { method: 'POST', body: { action: 'remove', previous: 'oi' } })).status, 403);
  f.plan = 'limited';
  assert.equal((await req(path + '/triggers', { method: 'POST', body: { action: 'remove', previous: 'oi' } })).status, 403);
  f.plan = 'full'; f.current[A].participants[0].admin = null; f.cfg[A].moderadores = [a];
  assert.equal((await req(path + '/automation')).status, 403);
});
test('scheduled messages use verified identity with existing subscription manager, never a client group or owner', async t => {
  const f = fixture(), calls = [];
  f.triggers = { list: async () => [] };
  const lid = '123456789012@lid'; f.current[A].participants[0] = { id: lid, phoneNumber: a, admin: 'admin' };
  f.scheduleManager = jid => {
    assert.equal(jid, A);
    return {
      listSchedules: async data => { calls.push(data); return { ok: true, schedules: [{ scheduleId: 'MSG-12345678', message: 'Olá', time: '08:00', weekdays: [1], status: 'active', ownerJid: a }] }; },
      createSchedule: async data => { calls.push(data); return { ok: false, reason: 'NOT_OWNER' }; }
    };
  };
  const req = await serve(t, f), path = '/groups/' + A;
  const res = await req(path + '/automation'); assert.equal(res.status, 200);
  assert.equal(res.data.scheduled.items[0].id, 'MSG-12345678'); assert.equal(res.data.scheduled.items[0].ownerJid, undefined);
  assert.deepEqual(new Set(calls[0].identity.aliases), new Set([a, lid]));
  assert.equal((await req(path + '/schedules', { method: 'POST', body: { action: 'add', time: '08:00', weekdays: [], message: 'Olá', groupId: B } })).status, 400);
  const denied = await req(path + '/schedules', { method: 'POST', body: { action: 'add', time: '08:00', weekdays: [], message: 'Olá' } });
  assert.equal(denied.status, 403); assert.equal(calls[1].groupId, A); assert.equal(calls[1].createdBy, a);
});
test('web mute and unmute reuse group-scoped runtime and protect elevated targets', async t => {
  const f = fixture(), req = await serve(t, f);
  const { isMuted, unmuteUser } = require('../../src/handlers/grupo/helpers');
  t.after(async () => (await unmuteUser(A, member)));
  const members = await req('/groups/' + A + '/members');
  const target = members.data.members.find(item => item.name === 'Pessoa Teste');
  const url = '/groups/' + A + '/members/' + target.ref + '/moderate';
  assert.equal(target.canMute, true);
  assert.equal((await req(url, { method: 'POST', body: { action: 'mute' } })).status, 200);
  assert.equal((await isMuted(A, member)), true); assert.equal((await isMuted(B, member)), false);
  assert.equal((await req(url, { method: 'POST', body: { action: 'unmute' } })).status, 200);
  assert.equal((await isMuted(A, member)), false);
  f.current[A].participants[2].admin = 'admin';
  assert.equal((await req(url, { method: 'POST', body: { action: 'mute' } })).status, 403);
});
test('persistent moderation is scoped, protects elevated members and sanitizes identities', async t => {
  const f = fixture(), req = await serve(t, f);
  f.current[A].participants.find(p => p.id === member).notify = 'Pessoa Teste';
  const view = await req('/groups/' + A + '/moderation');
  assert.equal(view.status, 200);
  const ref = view.data.members[0].ref;
  const post = body => req('/groups/' + A + '/moderation', { method: 'POST', body });
  assert.equal((await post({ action: 'restrict', ref, kind: 'mute', reason: 'Teste', expiresAt: new Date(Date.now() + 60000).toISOString() })).status, 200);
  const after = await req('/groups/' + A + '/moderation');
  assert.equal(after.data.restrictions.at(-1).status, 'active');
  assert.equal(JSON.stringify(after.data).includes(member), false);
  assert.equal((await req('/groups/' + B + '/moderation')).status, 403);
  assert.equal((await post({ action: 'role', ref, name: 'Auxiliar', permissions: ['promote'] })).status, 400);
  assert.equal((await post({ action: 'role', ref, name: 'Auxiliar', permissions: ['mute'] })).status, 200);
  assert.equal((await post({ action: 'block', command: 'desmute' })).status, 400);
  assert.equal((await post({ action: 'block', command: 'ping', ref })).status, 200);
  assert.equal((await post({ action: 'emergency', minutes: 10 })).status, 200);
  assert.equal((await post({ action: 'end-emergency' })).status, 200);
  assert.equal((await post({ action: 'revoke', id: after.data.restrictions.at(-1).id })).status, 200);
  f.current[A].participants.find(p => p.id === member).admin = 'admin';
  assert.equal((await post({ action: 'restrict', ref, kind: 'return' })).status, 403);
  f.current[A].participants.find(p => p.id === a).admin = null;
  f.cfg[A].moderadores = [a];
  assert.equal((await post({ action: 'emergency', minutes: 10 })).status, 403);
});

test('moderacao usa nome cadastrado e nao apresenta alvos duplicados ou edicao sem plano', async t => {
  const f = fixture(), req = await serve(t,f);
  const path='/groups/'+A+'/moderation';
  const first=await req(path);
  assert.equal(first.status,200); assert.equal(first.data.canConfigure,true);
  assert.equal(first.data.members[0].name,'Pessoa Teste');
  f.current[A].participants.push({id:'5511000000005@s.whatsapp.net',notify:'Pessoa Teste'});
  const duplicates=await req(path); assert.equal(duplicates.data.members.length,0);
  assert.equal((await req(path,{method:'POST',body:{action:'restrict',ref:'invalid',kind:'mute'}})).status,400);
  f.plan='limited';
  const limited=await req(path); assert.equal(limited.data.canConfigure,false); assert.deepEqual(limited.data.members,[]);
});

test('agenda do painel verifica grupo, plano, consentimento e perde acesso ao rebaixar',async t=>{
 const f=fixture(),writes=[];
 f.agendaIdentity=async id=>({id,aliases:[id]});
 f.agendaBlocked=async()=>{};
 f.agendaEvents={list:async group=>{assert.equal(group,A);return [];},create:async(_sock,group,person,body)=>{writes.push({group,person,body});return {code:'abc12345'};},rsvp:async()=>({mine:'yes'}),cancel:async()=>{}};
 f.agendaPolls={list:async()=>[],create:async()=>{writes.push('poll');return {code:'abc12345'};},close:async()=>{}};
 const req=await serve(t,f),base='/groups/'+A+'/agenda';
 assert.equal((await req(base,{token:'profile'})).status,403);
 assert.equal((await req('/groups/'+B+'/agenda')).status,403);
 assert.equal((await req(base)).status,200);
 assert.equal((await req(base+'/polls',{method:'POST',body:{question:'Teste',consent:false}})).status,400);
 f.cfg[A].botAtivo=false;assert.equal((await req(base+'/polls',{method:'POST',body:{question:'Teste',consent:true}})).status,403);f.cfg[A].botAtivo=true;
 f.plan='limited';assert.equal((await req(base+'/events',{method:'POST',body:{title:'Teste'}})).status,403);
 f.plan='full';assert.equal((await req(base+'/events',{method:'POST',body:{title:'Teste'}})).status,201);assert.equal(writes[0].group,A);assert.equal(writes[0].person.id,a);
 f.current[A].participants[0].admin=null;f.cfg[A].moderadores=[a];
 assert.equal((await req(base)).status,200);
 assert.equal((await req(base+'/events',{method:'POST',body:{title:'Teste'}})).status,403);
 assert.equal((await req(base+'/events/abc12345/rsvp',{method:'POST',body:{response:'yes',notify:false,occurrence:1}})).status,200);
 assert.equal(writes.length,1);
});

test('temporada do painel exige grupo autorizado, plano completo e adesão explícita',async t=>{
 const f=fixture(),writes=[];
 f.seasonIdentity=async id=>({id,aliases:[id]});
 f.seasonService={view:async(_sock,group)=>{assert.equal(group,A);return {season:null};},start:async(_sock,group,person,body)=>{writes.push({group,person,body});return {code:'abc12345'};},join:async(_sock,group,person,code,consent)=>{assert.equal(group,A);assert.equal(consent,true);return {joined:true};},leave:async()=>({joined:false}),cancel:async()=>({status:'cancelled'})};
 const req=await serve(t,f),base='/groups/'+A+'/season';
 assert.equal((await req(base,{token:'profile'})).status,403);
 assert.equal((await req('/groups/'+B+'/season')).status,403);
 f.plan='limited';assert.equal((await req(base,{method:'POST',body:{name:'Teste'}})).status,403);
 f.plan='full';assert.equal((await req(base,{method:'POST',body:{name:'Teste',consent:true}})).status,201);assert.equal(writes[0].group,A);assert.equal(writes[0].person.id,a);
 f.current[A].participants[0].admin=null;f.cfg[A].moderadores=[a];
 assert.equal((await req(base)).status,200);assert.equal((await req(base,{method:'POST',body:{name:'Teste'}})).status,403);
 assert.equal((await req(base+'/abc12345/join',{method:'POST',body:{consent:true}})).status,200);
 assert.equal(writes.length,1);
});

test('painel do mural restringe leitura, escrita administrativa, plano, sessão e grupo',async t=>{
 const f=fixture(),writes=[];
 f.boardIdentity=async id=>({id,aliases:[id]});
 f.communityBoard={
  list:async(_sock,group,person,opts)=>{assert.equal(group,A);assert.equal(person.id,a);return {config:{highlights:true,threshold:3,suggestions:true},canConfigure:opts.review,highlights:[],suggestions:[]};},
  configure:async(_sock,group,person,patch)=>{writes.push({group,person,patch});return patch;},
  suggestion:async(_sock,group,person,body)=>{writes.push({group,person,body});return {code:'abc123def456'};},
  action:async(_sock,group,person,code,body)=>{writes.push({group,person,code,body});return {ok:true};}
 };
 const req=await serve(t,f),base='/groups/'+A+'/board';
 assert.equal((await req(base,{token:'profile'})).status,403);
 assert.equal((await req('/groups/'+B+'/board')).status,403);
 assert.equal((await req(base)).status,200);
 f.plan='limited';assert.equal((await req(base+'/config',{method:'PATCH',body:{threshold:4}})).status,403);
 f.plan='full';assert.equal((await req(base+'/config',{method:'PATCH',body:{threshold:4}})).status,200);
 assert.equal(writes[0].group,A);
 assert.equal((await req(base+'/suggestions',{method:'POST',body:{text:'Teste',consent:true,group:B}})).status,400);
 assert.equal((await req(base+'/suggestions',{method:'POST',body:{text:'Teste de ideia',consent:true,requestId:'test'}})).status,201);
 const url=base+'/abc123def456/action';
 assert.equal((await req(url,{method:'POST',body:{action:'accept'}})).status,200);
 f.current[A].participants[0].admin=null;f.cfg[A].moderadores=[a];
 assert.equal((await req(base)).data.canConfigure,false);
 assert.equal((await req(url,{method:'POST',body:{action:'remove'}})).status,403);
 assert.equal((await req(url,{method:'POST',body:{action:'report',reason:'privacy'}})).status,200);
 f.cfg[A].moderadores=[];assert.equal((await req(base)).status,403);
 assert.ok(writes.every(w=>w.group===A));
});

test('relatórios e modelos usam grupo autenticado, período e prévia confirmada',async t=>{
 const f=fixture(),calls=[];
 f.cfg[A]={antiFloodAtivo:false,antiFloodLimite:10,slowModeAtivo:false};
 f.statistics={report:async(group,days,meta)=>{calls.push({group,days,meta:meta.id});return {days:Number(days??7),from:'2026-12-23',through:'2026-12-29',observed:5,counted:4,attempts:2,outcomes:{dispatched:1,blocked:1,error:0,unhandled:0},categories:{messages:3,commands:1},commands:[{command:'/ping',category:'tools',attempts:2,dispatched:1,blocked:1,error:0,unhandled:0}],daily:[],hourly:[],members:[{name:'Nome privado do membro'}]};}};
 const req=await serve(t,f),base='/groups/'+A+'/reports';
 assert.equal((await req(base,{token:'profile'})).status,403);
 assert.equal((await req('/groups/'+B+'/reports')).status,403);
 const report=await req(base+'?days=14');assert.equal(report.status,200);assert.equal(report.data.days,14);assert.equal(calls[0].group,A);
 const exported=await req(base+'/export?days=7');assert.equal(exported.status,200);assert.match(exported.data.csv,/ping/);assert.doesNotMatch(exported.data.csv,/Nome privado do membro/);
 const models=await req(base+'/templates');assert.equal(models.data.canApply,true);
 const model=models.data.templates.find(x=>x.id==='equilibrado'),post=body=>req(base+'/templates',{method:'POST',body});
 assert.equal((await post({id:model.id,fingerprint:model.fingerprint,confirm:false})).status,400);
 const payload={id:model.id,fingerprint:model.fingerprint,confirm:true};
 assert.equal((await post(payload)).status,400);
 assert.equal((await post({...payload,acceptRemoval:true,antiLink:true})).status,400);
 f.plan='unavailable';
 const partial=(await req(base+'/templates')).data;
 assert.equal(partial.canApply,false);
 assert.ok(partial.diagnostics.some(row=>row.status==='unknown'));
 assert.ok(partial.diagnostics.some(row=>row.title==='Slow Mode'));
 f.plan='full';
 f.cfg[A].antiFloodLimite=11;assert.equal((await post({id:model.id,fingerprint:model.fingerprint,confirm:true})).status,409);
 const fresh=(await req(base+'/templates')).data.templates.find(x=>x.id==='equilibrado');
 f.plan='limited';assert.equal((await post({id:fresh.id,fingerprint:fresh.fingerprint,confirm:true,acceptRemoval:true})).status,403);
 f.plan='full';assert.equal((await post({id:fresh.id,fingerprint:fresh.fingerprint,confirm:true,acceptRemoval:true})).status,200);assert.equal(f.cfg[A].antiFloodLimite,12);
 assert.equal((await post({...payload,fingerprint:fresh.fingerprint,acceptRemoval:true})).status,409);
 f.current[A].participants[0].admin=null;f.cfg[A].moderadores=[a];
 assert.equal((await req(base)).status,200);assert.equal((await req(base+'/templates')).data.canApply,false);
 assert.equal((await post({id:fresh.id,fingerprint:fresh.fingerprint,confirm:true,acceptRemoval:true})).status,403);
 f.cfg[A].moderadores=[];assert.equal((await req(base)).status,403);
});
