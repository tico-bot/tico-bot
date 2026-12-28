'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminEconomyService, validateReason } = require('../../src/services/tico-admin-economy');
const ADMIN = '5511000000001@s.whatsapp.net';
const ORIGEM = '5511000000002@s.whatsapp.net';
const DESTINO = '5511000000003@s.whatsapp.net';
const ALIAS = '1234567890123@lid';
const GRUPO = '5511000000000-123456789@g.us';
const REASON = 'Correcao de saldo por erro de registro';

function fixture({ role = 'admin', auditFails = false, debitFails = false, legacyAliases = [], verifiedAliases = [], rows = null } = {}) {
  const walletRows = rows || [{ idWhatsApp: ORIGEM, gold: 40 }, { idWhatsApp: DESTINO, gold: 10 }];
  const calls = [];
  const query = value => ({ select() { return this; }, limit() { return this; }, async lean() { return value; } });
  const User = {
    findOne(filter) { assert.deepEqual(filter, { idWhatsApp: ADMIN }); return query({ role }); },
    async updateMany(filter, pipeline, options) { calls.push(['legacy-reset', filter, pipeline, options]); return { modifiedCount: 1 }; },
  };
  const Wallet = {
    async exists(filter) { return walletRows.some(w => filter.idWhatsApp.$in.includes(w.idWhatsApp)); },
    find(filter) { return query(walletRows.filter(w => filter.idWhatsApp.$in.includes(w.idWhatsApp))); },
    async updateOne(filter, pipeline, options) { calls.push(['reset-member', filter, pipeline, options]); return { modifiedCount: 1 }; },
    async updateMany(filter, pipeline, options) { calls.push(['reset-wallets', filter, pipeline, options]); return { modifiedCount: 2 }; },
  };
  const Audit = {
    async create(record) {
      calls.push(['audit-start', record]);
      if (auditFails) throw new Error('audit unavailable');
      return { _id: 'audit-123' };
    },
    async updateOne(filter, update) { calls.push(['audit-end', filter, update]); return { matchedCount: 1 }; },
  };
  const svc = createAdminEconomyService({
    Wallet, User, Audit,
    resolveAliases: async ([id], opts) => id === ORIGEM
      ? [id, ...(opts.verifiedOnly ? verifiedAliases : legacyAliases)] : [id],
    debit: async (...args) => {
      calls.push(['debit', ...args]);
      if (debitFails) throw new RangeError('saldo insuficiente');
      return { gold: 40 + args[2] };
    },
    transfer: async (...args) => {
      calls.push(['transfer', ...args]);
      return { de: { gold: 40 - args[3] }, para: { gold: 10 + args[3] } };
    },
  });
  return { svc, calls };
}
const remove = overrides => ({ idWhatsApp: ORIGEM, idGrupo: GRUPO,
  operacao: 'remover', valor: 20, motivo: REASON, ...overrides });
const transfer = overrides => ({ idOrigem: ORIGEM, idDestino: DESTINO, idGrupo: GRUPO,
  valor: 20, motivo: REASON, ...overrides });

test('no grants or absolute setting even to authenticated admin', async () => {
  const { svc, calls } = fixture();
  for (const operacao of [undefined, 'dar', 'definir', 'set']) {
    await assert.rejects(svc.execute(ADMIN, 'remove', remove({ operacao })), err => err.status === 403);
  }
  assert.deepEqual(calls, []);
});
test('unauthorized actor, missing or commercial reason, unsafe quantities denied', async () => {
  const { svc, calls } = fixture();
  for (const motivo of ['', 'paguei via Pix pela prata', 'Venda por R$ 100 reais', 'corrigir saldo\nxpto']) {
    await assert.rejects(svc.execute(ADMIN, 'remove', remove({ motivo })), err => err.status === 400);
  }
  for (const valor of [0, -1, 1.5, 2 ** 53, '10']) {
    await assert.rejects(svc.execute(ADMIN, 'remove', remove({ valor })), err => err.status === 400);
  }
  const nonAdmin = fixture({ role: 'user' });
  await assert.rejects(nonAdmin.svc.execute(ADMIN, 'remove', remove()), err => err.status === 403);
  assert.deepEqual(calls, []);
  assert.deepEqual(nonAdmin.calls, []);
  assert.equal(validateReason(REASON), REASON);
});
test('debit writes pre-audit, exact single wallet then outcome; no legacy aggregate mutation', async () => {
  const { svc, calls } = fixture();
  const result = await svc.execute(ADMIN, 'remove', remove());
  assert.deepEqual(result, { ok: true, idWhatsApp: ORIGEM, goldAtual: 20, auditoriaId: 'audit-123', auditoriaPendente: false });
  assert.deepEqual(calls.map(c => c[0]), ['audit-start', 'debit', 'audit-end']);
  assert.equal(calls[0][1].usuario, ADMIN);
  assert.equal(JSON.parse(calls[0][1].detalhe).reason, REASON);
  assert.deepEqual(calls[1].slice(1), [ORIGEM, GRUPO, -20, 'Correcao admin audit-123', { exactWallet: true }]);
  assert.equal(JSON.parse(calls[2][2].$set.detalhe).resultado.goldAtual, 20);
});
test('insufficient source and ambiguous aliases do not write', async () => {
  const { svc, calls } = fixture();
  await assert.rejects(svc.execute(ADMIN, 'transfer', transfer({ valor: 41 })), err => err.status === 409);
  const ambiguous = fixture({ legacyAliases: [ALIAS], rows: [{ idWhatsApp: ALIAS, gold: 50 }] });
  await assert.rejects(ambiguous.svc.execute(ADMIN, 'remove', remove()), err => err.status === 409);
  const duplicate = fixture({ verifiedAliases: [ALIAS], legacyAliases: [ALIAS],
    rows: [{ idWhatsApp: ALIAS, gold: 50 }, { idWhatsApp: ORIGEM, gold: 40 }] });
  await assert.rejects(duplicate.svc.execute(ADMIN, 'remove', remove()), err => err.status === 409);
  assert.deepEqual(calls, []);
  assert.deepEqual(ambiguous.calls, []);
  assert.deepEqual(duplicate.calls, []);
});
test('transfer conserves existing balance and audit ties both sides', async () => {
  const { svc, calls } = fixture();
  const result = await svc.execute(ADMIN, 'transfer', transfer());
  assert.equal(result.goldOrigem + result.goldDestino, 50);
  assert.deepEqual(calls[1].slice(1), [ORIGEM, DESTINO, GRUPO, 20, 'Correcao admin audit-123', { exactWallet: true }]);
  assert.equal(JSON.parse(calls[0][1].detalhe).destination, DESTINO);
});
test('audit unavailable fails closed; race insufficient after pre-audit records noncompletion', async () => {
  const a = fixture({ auditFails: true });
  await assert.rejects(a.svc.execute(ADMIN, 'remove', remove()), err => err.status === 503);
  assert.deepEqual(a.calls.map(c => c[0]), ['audit-start']);
  const b = fixture({ debitFails: true });
  await assert.rejects(b.svc.execute(ADMIN, 'remove', remove()), err => err.status === 409);
  assert.deepEqual(b.calls.map(c => c[0]), ['audit-start', 'debit', 'audit-end']);
  assert.equal(JSON.parse(b.calls[2][2].$set.detalhe).resultado, 'nao-concluido');
});
test('reset operations need reason and use atomic same-document history; only explicit global includes legacy', async () => {
  const { svc, calls } = fixture();
  await assert.rejects(svc.execute(ADMIN, 'reset-group', { idGrupo: GRUPO }), err => err.status === 400);
  await svc.execute(ADMIN, 'reset-member', { idWhatsApp: ORIGEM, idGrupo: GRUPO, motivo: REASON });
  let reset = calls.find(c => c[0] === 'reset-member');
  assert.deepEqual(reset[1], { idWhatsApp: ORIGEM, idGrupo: GRUPO, gold: { $gt: 0 } });
  assert.deepEqual(reset[3], { updatePipeline: true });
  assert.equal(reset[2][0].$set.gold, 0);
  assert.equal(reset[2][0].$set.goldHistory.$slice[0].$concatArrays[1][0].amount, '$gold');
  assert.equal(calls.some(c => c[0] === 'legacy-reset'), false);
  const globalResult = await svc.execute(ADMIN, 'reset-user', { idWhatsApp: ORIGEM, motivo: REASON });
  assert.equal(globalResult.carteirasLegadasAtualizadas, 1);
  reset = calls.find(c => c[0] === 'legacy-reset');
  assert.deepEqual(reset[1], { idWhatsApp: { $in: [ORIGEM] }, gold: { $gt: 0 } });
});
