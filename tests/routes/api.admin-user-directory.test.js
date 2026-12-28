'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../../src/models/Usuario');
const CarteiraGrupo = require('../../src/models/CarteiraGrupo');
const LidMapping = require('../../src/models/LidMapping');
const ContratoTrabalho = require('../../src/models/trabalho/ContratoTrabalho');
const { lerBusca, montarFiltrosBusca, selecionarCarteiraGrupo } = require('../../src/services/tico-admin-user-directory');

process.env.JWT_SECRET = 'admin-directory-test-only-secret-with-sufficient-length';
const apiRouter = require('../../src/routes/api');
const ADMIN = '5511000000001@s.whatsapp.net';
const ADMIN_LID = '100000000000001@lid';
const OTHER_ADMIN = '5511000000002@s.whatsapp.net';
const PN = '5565990000042@s.whatsapp.net';
const LID = '100000000000042@lid';
const AMB_PN = '5511000000099@s.whatsapp.net';
const AMB_LID_A = '100000000000099@lid';
const AMB_LID_B = '100000000000100@lid';
const NO_PN_DOC = '5565990000043@s.whatsapp.net';
const ONLY_LID = '100000000000043@lid';
const UNVERIFIED_PN = '5511000000044@s.whatsapp.net';
const UNVERIFIED_LID = '100000000000044@lid';
const WALLET_ONLY = '5511999110077@s.whatsapp.net';
const WALLET_ALIAS_PN = '5511999110088@s.whatsapp.net';
const WALLET_ALIAS_LID = '100000000000088@lid';
const UID = 'a'.repeat(24);
const G1 = '120363000000000001@g.us';
const G2 = '120363000000000002@g.us';

const users = [
  { idWhatsApp: ADMIN, role: 'admin', username: 'adminone', passwordHash: 'SECRET_HASH', tokenVersion: 0, nome: 'Administrador', uid: '1'.repeat(24) },
  { idWhatsApp: ADMIN_LID, nome: 'Alias admin', role: 'user' },
  { idWhatsApp: OTHER_ADMIN, role: 'admin', username: 'admintwo', passwordHash: 'SECRET_HASH', tokenVersion: 0, nome: 'Administrador Dois' },
  { idWhatsApp: PN, nome: 'João legado', telefone: '+55 (65) 99000-0042', warnings: { 'grupo1': 2 }, uid: 'b'.repeat(24) },
  { idWhatsApp: LID, displayName: 'João da Silva', username: 'joaosilva', passwordHash: 'SECRET_HASH', email: 'private@example.test', tokenVersion: 5, uid: UID, role: 'user', warnings: { 'grupo1': 1, 'grupo2': 3 }, banido: true },
  { idWhatsApp: AMB_PN, nome: 'Ambíguo PN' },
  { idWhatsApp: AMB_LID_A, nome: 'Ambíguo LID A' },
  { idWhatsApp: AMB_LID_B, nome: 'Ambíguo LID B' },
  { idWhatsApp: ONLY_LID, nome: 'Alias verificado sem perfil PN' },
  { idWhatsApp: UNVERIFIED_PN, nome: 'Não verificado PN' },
  { idWhatsApp: UNVERIFIED_LID, nome: 'Não verificado LID' },
  { idWhatsApp: '5511000000066@s.whatsapp.net', nome: 'Maria Luz', telefone: '(65) 99999-0066' },
];
const mappings = [
  { pn: ADMIN, lid: ADMIN_LID, source: 'group_metadata' },
  { pn: PN, lid: LID, source: 'group_metadata' },
  { pn: NO_PN_DOC, lid: ONLY_LID, source: 'group_metadata' },
  { pn: AMB_PN, lid: AMB_LID_A, source: 'group_metadata' },
  { pn: AMB_PN, lid: AMB_LID_B, source: 'group_metadata' },
  { pn: UNVERIFIED_PN, lid: UNVERIFIED_LID, source: null },
  { pn: WALLET_ALIAS_PN, lid: WALLET_ALIAS_LID, source: 'group_metadata' },
];
const wallets = [
  { idWhatsApp: LID, idGrupo: G1, nomeGrupo: 'Grupo A', xp: 50, gold: 40, mensagens: 10, banco: { amount: 200 } },
  { idWhatsApp: PN, idGrupo: G1, nomeGrupo: 'Grupo A', xp: 90, gold: 60, mensagens: 3, banco: { amount: 100 } },
  { idWhatsApp: LID, idGrupo: G2, nomeGrupo: 'Grupo B', xp: 20, gold: 5, mensagens: 7, banco: { amount: 30 } },
  { idWhatsApp: AMB_LID_A, idGrupo: G1, xp: 500, gold: 500, mensagens: 500 },
  { idWhatsApp: UNVERIFIED_LID, idGrupo: G1, xp: 1, gold: 5 },
  { idWhatsApp: WALLET_ONLY, idGrupo: G1, nome: 'Carteira Avulsa', gold: 10 },
  { idWhatsApp: WALLET_ONLY, idGrupo: G2, nome: 'Carteira Avulsa', gold: 20 },
  { idWhatsApp: WALLET_ALIAS_LID, idGrupo: G1, nome: 'Carteira por alias' },
];

function match(row, filter) {
  return Object.entries(filter || {}).every(([field, condição]) => {
    if (field === '$or') return condição.some(item => match(row, item));
    if (field === '$and') return condição.every(item => match(row, item));
    const val = row[field];
    if (condição instanceof RegExp) return typeof val === 'string' && condição.test(val);
    if (condição && typeof condição === 'object' && !Array.isArray(condição)) {
      return Object.entries(condição).every(([op, rhs]) => {
        if (op === '$in') return rhs.includes(val);
        if (op === '$ne') return val !== rhs;
        if (op === '$type') return typeof val === rhs;
        if (op === '$regex') return typeof val === 'string' && rhs.test(val);
        throw new Error('Unexpected operator ' + op);
      });
    }
    return val === condição;
  });
}
function query(rows, one = false, log) {
  let selected = rows, projection;
  return {
    select(value) { projection = value; log?.push(value); return this; },
    sort() { return this; },
    limit(value) { selected = selected.slice(0, value); return this; },
    maxTimeMS() { return this; },
    lean: async () => {
      const project = u => {
        if (!projection) return { ...u };
        const out = {};
        for (const campo of projection.split(/\s+/u)) {
          if (campo.startsWith('banco.')) {
            if (u.banco) out.banco = { amount: u.banco.amount };
          } else if (Object.hasOwn(u, campo)) out[campo] = u[campo];
        }
        return out;
      };
      return one ? (selected[0] ? project(selected[0]) : null) : selected.map(project);
    },
  };
}
const originals = {
  find: Usuario.find, findOne: Usuario.findOne, updateMany: Usuario.updateMany,
  walletFind: CarteiraGrupo.find, walletFindOne: CarteiraGrupo.findOne,
  walletAggregate: CarteiraGrupo.aggregate, walletExists: CarteiraGrupo.exists,
  walletUpdate: CarteiraGrupo.findOneAndUpdate, mappingFind: LidMapping.find,
  contratoFind: ContratoTrabalho.find,
};
const projections = [];
const mutations = [];
const walletUpdates = [];
let server, base;
const auth = (id, role = 'admin', tokenType = 'admin-session') => ({
  Authorization: 'Bearer ' + jwt.sign({ idWhatsApp: id, role, tokenType, tokenVersion: 0,
    sessionId: 'test-session-' + id }, process.env.JWT_SECRET, { expiresIn: '5m' }),
  'Content-Type': 'application/json',
});
test.before(async () => {
  Usuario.find = filter => query(users.filter(u => match(u, filter)), false, projections);
  Usuario.findOne = filter => query(users.filter(u => match(u, filter)), true, projections);
  Usuario.updateMany = async (filter, update) => {
    mutations.push({ filter, update });
    return { matchedCount: users.filter(u => match(u, filter)).length };
  };
  CarteiraGrupo.find = filter => query(wallets.filter(u => match(u, filter)));
  CarteiraGrupo.findOne = filter => query(wallets.filter(u => match(u, filter)), true);
  CarteiraGrupo.aggregate = async pipeline => {
    if (pipeline[1].$group._id === '$idWhatsApp') {
      const encontrados = new Map();
      for (const wallet of wallets.filter(w => match(w, pipeline[0].$match))) {
        encontrados.set(wallet.idWhatsApp, { _id: wallet.idWhatsApp, nome: wallet.nome });
      }
      return [...encontrados.values()].slice(0, pipeline.at(-1).$limit);
    }
    return [{ _id: G1, nomeGrupo: 'Grupo A' }, { _id: G2, nomeGrupo: 'Grupo B' }];
  };
  CarteiraGrupo.exists = async filter => wallets.some(w => match(w, filter));
  CarteiraGrupo.findOneAndUpdate = (filter, update) => {
    walletUpdates.push({ filter, update });
    return query([{ ...wallets.find(w => match(w, filter)), ...update.$set }], true);
  };
  LidMapping.find = filter => query(mappings.filter(u => match(u, filter)));
  ContratoTrabalho.find = () => query([]);
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
test.after(async () => {
  Usuario.find = originals.find; Usuario.findOne = originals.findOne;
  Usuario.updateMany = originals.updateMany; CarteiraGrupo.find = originals.walletFind;
  CarteiraGrupo.findOne = originals.walletFindOne;
  CarteiraGrupo.aggregate = originals.walletAggregate; CarteiraGrupo.exists = originals.walletExists;
  CarteiraGrupo.findOneAndUpdate = originals.walletUpdate;
  LidMapping.find = originals.mappingFind; ContratoTrabalho.find = originals.contratoFind;
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
const lookup = async (q, extra = '', header = auth(ADMIN)) => fetch(base + '/admin/usuarios/busca?q=' + encodeURIComponent(q) + extra, { headers: header });
const detail = id => fetch(base + '/admin/usuario/' + encodeURIComponent(id), { headers: auth(ADMIN) });

test('busca requer sessão admin e nega token normal', async () => {
  assert.equal((await lookup('65', '', {})).status, 401);
  assert.equal((await lookup('65', '', auth(ADMIN, 'admin', 'profile'))).status, 401);
  assert.equal((await lookup('65', '', auth(LID, 'user'))).status, 401);
});
test('busca incremental 65 encontra PN e telefone formatado, deduplica e protege segredos', async () => {
  const response = await lookup('65');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/u);
  const data = await response.json();
  assert.equal(data.total, 3);
  assert.equal(data.page, 1);
  assert.equal(data.limit, 20);
  assert.equal(data.hasMore, false);
  const item = data.usuarios.find(u => u.idWhatsApp === LID);
  assert.equal(item.nome, 'João da Silva');
  assert.equal(item.uid, UID);
  assert.deepEqual(item.aliases, [PN]);
  assert.equal(item.warns, 5);
  assert.equal(item.telefone, '5565990000042');
  assert.ok(data.usuarios.some(u => u.idWhatsApp === ONLY_LID));
  assert.ok(data.usuarios.some(u => u.nome === 'Maria Luz'));
  assert.doesNotMatch(JSON.stringify(data), /SECRET_HASH|private@example|passwordHash|tokenVersion|sessionId|email/iu);
  assert.ok(projections.every(s => !s.includes('passwordHash') && !s.includes('email')));
});
test('busca por nome, acento, username, telefone formatado, UID e alias completo', async () => {
  for (const q of ['Joao', 'João', '@joaosilva', '+55 (65) 99000-0042', UID, LID, PN]) {
    const res = await lookup(q);
    assert.equal(res.status, 200, q);
    const data = await res.json();
    assert.ok(data.usuarios.some(u => u.idWhatsApp === LID), q);
  }
  const unverified = await (await lookup(UNVERIFIED_LID)).json();
  assert.equal(unverified.total, 1);
  assert.equal(unverified.usuarios[0].idWhatsApp, UNVERIFIED_LID);
  assert.equal(unverified.usuarios[0].telefone, '—');
  assert.deepEqual(unverified.usuarios[0].aliases, []);
  const ambiguous = await (await lookup(AMB_LID_A)).json();
  assert.equal(ambiguous.total, 1);
  assert.equal(ambiguous.usuarios[0].telefone, '—');
  assert.deepEqual(ambiguous.usuarios[0].aliases, []);
});
test('página/limite são validados, regex literal não vira consulta arbitrária', async () => {
  const first = await (await lookup('65', '&limit=1&page=1')).json();
  const second = await (await lookup('65', '&limit=1&page=2')).json();
  assert.equal(first.total, second.total);
  assert.equal(first.hasMore, true);
  assert.notEqual(first.usuarios[0].idWhatsApp, second.usuarios[0].idWhatsApp);
  assert.equal((await lookup('6')).status, 400);
  assert.equal((await lookup('65', '&limit=31')).status, 400);
  assert.equal((await lookup('65', '&page=101')).status, 400);
  assert.equal((await lookup('a'.repeat(81))).status, 400);
  const escaped = await (await lookup('.*')).json();
  assert.equal(escaped.total, 0);
  assert.throws(() => lerBusca({ q: { $ne: null } }), { status: 400 });
  assert.throws(() => lerBusca({ q: '\u0301\u0301' }), { status: 400 });
  assert.throws(() => lerBusca({ q: '\u200b\u200b' }), { status: 400 });
  assert.ok(montarFiltrosBusca('Joao').filtros[0].nome.test('JOÃO'));
});
test('detalhe escolhe conta registrada e espelha máximos da carteira sem dupla contagem', async () => {
  const res = await detail(PN);
  assert.equal(res.status, 200);
  const { usuario: u } = await res.json();
  assert.equal(u.idWhatsApp, LID);
  assert.equal(u.registrado, true);
  assert.equal(u.username, 'joaosilva');
  assert.equal(u.banido, true);
  assert.equal(u.warns, 5);
  assert.deepEqual(u.warnsPorGrupo, { grupo1: 2, grupo2: 3 });
  assert.equal(u.xp, 110);
  assert.equal(u.gold, 65);
  assert.equal(u.mensagens, 17);
  assert.equal(u.bancoInvestido, 130);
  assert.equal(u.grupos.length, 2);
  assert.equal(u.grupos.find(g => g.idGrupo === G1).bancoInvestido, 100);
  assert.doesNotMatch(JSON.stringify(u), /SECRET_HASH|private@example|passwordHash|tokenVersion|sessionId|email/i);
  assert.equal(selecionarCarteiraGrupo(wallets.filter(w => w.idGrupo === G1 && [LID, PN].includes(w.idWhatsApp)), LID).idWhatsApp, PN);
});
test('ban administrativo protege administrador, próprio alias e permite alvo exato normal', async () => {
  const ban = id => fetch(base + '/admin/usuario/' + encodeURIComponent(id) + '/ban', {
    method: 'PATCH', headers: auth(ADMIN), body: JSON.stringify({ banido: true }),
  });
  assert.equal((await ban(ADMIN)).status, 403);
  assert.equal((await ban(ADMIN_LID)).status, 403);
  assert.equal((await ban(OTHER_ADMIN)).status, 403);
  assert.equal(mutations.length, 0);
  const ok = await ban(PN);
  assert.equal(ok.status, 200);
  assert.equal(mutations.length, 1);
  assert.deepEqual(new Set(mutations[0].filter.idWhatsApp.$in), new Set([PN, LID]));
  assert.deepEqual(mutations[0].filter.role, { $ne: 'admin' });
});

test('carteiras sem Usuario aparecem uma única vez por nome, JID ou alias PN verificado', async () => {
  for (const q of ['Carteira Avulsa', WALLET_ONLY]) {
    const res = await lookup(q);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.total, 1);
    assert.equal(data.usuarios[0].idWhatsApp, WALLET_ONLY);
    assert.equal(data.usuarios[0].nome, 'Carteira Avulsa');
    assert.equal(data.usuarios[0].role, 'user');
    assert.equal(data.usuarios[0].registrado, false);
    assert.equal(data.usuarios[0].warns, 0);
  }
  const byAlias = await (await lookup(WALLET_ALIAS_PN)).json();
  assert.equal(byAlias.usuarios[0].idWhatsApp, WALLET_ALIAS_LID);
  assert.deepEqual(byAlias.usuarios[0].aliases, [WALLET_ALIAS_PN]);
  const { usuario } = await (await detail(WALLET_ONLY)).json();
  assert.equal(usuario.gold, 30);
  assert.equal(usuario.registrado, false);
});
test('nível por JID canônico válido seleciona a carteira representante da mesma identidade', async () => {
  const res = await fetch(base + '/admin/usuario/' + encodeURIComponent(LID) + '/level', {
    method: 'PATCH', headers: auth(ADMIN), body: JSON.stringify({ idGrupo: G1, level: 2, xp: 120 }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(walletUpdates.at(-1).filter, { idWhatsApp: PN, idGrupo: G1 });
  assert.deepEqual(walletUpdates.at(-1).update.$set, { level: 2, xp: 120 });
});
test('bloqueia ajuste econômico legado quando existe carteira de alias não verificado', async () => {
  const antes = mutations.length;
  const res = await fetch(base + '/admin/usuario/' + encodeURIComponent(UNVERIFIED_PN) + '/gold', {
    method: 'PATCH', headers: auth(ADMIN), body: JSON.stringify({ idGrupo: G1, valor: 10, operacao: 'remover', motivo: 'Correcao de saldo por duplicidade' }),
  });
  assert.equal(res.status, 409);
  assert.equal(mutations.length, antes);
});
test('limite incremental é independente do login e de outro administrador', async () => {
  let limitado = false;
  for (let i = 0; i < 95; i++) {
    const res = await lookup('semresultado');
    if (res.status === 429) {
      limitado = true;
      assert.match(res.headers.get('cache-control'), /no-store/u);
      break;
    }
    assert.equal(res.status, 200);
  }
  assert.equal(limitado, true);
  assert.equal((await lookup('65', '', auth(OTHER_ADMIN))).status, 200);
  assert.equal((await fetch(base + '/admin/verify', { headers: auth(ADMIN) })).status, 200);
});
