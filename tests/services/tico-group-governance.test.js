const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryModel } = require('../helpers/group-moderation-store');
const { createGovernance, verifiedIds, canonicalCommand } = require('../../src/services/tico-group-governance');
const group = '12345@g.us', pn = '5511999999999@s.whatsapp.net', lid = '888888888888@lid';
test('restrições persistem entre instâncias, isolam grupos e expiram sem recriação', async () => {
  const model = createMemoryModel();
  let clock = Date.now();
  const first = createGovernance({ model, now: () => clock });
  await first.restrict(group, [pn, lid], { actor: pn, expiresAt: new Date(clock + 1000) });
  const restarted = createGovernance({ model, now: () => clock });
  assert.equal(await restarted.has(group, [lid]), true);
  assert.equal(await restarted.has('67890@g.us', [pn]), false);
  clock += 1001;
  assert.equal(await restarted.has(group, [pn]), false);
  assert.equal(await restarted.has(group, [lid]), false);
  await restarted.revoke(group, [lid]);
  const revision = (await restarted.read(group)).revision;
  await restarted.revoke(group, [pn]);
  assert.equal((await restarted.read(group)).revision, revision);
});
test('concessões concorrentes PN/LID resultam em uma restrição e preservam outras ações', async () => {
  const model = createMemoryModel();
  const service = createGovernance({ model });
  await Promise.all([
    service.restrict(group, [pn, lid], { reason: 'Primeira' }),
    service.restrict(group, [lid, pn], { reason: 'Segunda' }),
    service.configure(group, pn, { action: 'emergency', minutes: 1 }),
  ]);
  const state = await service.read(group);
  assert.equal(state.restrictions.length, 1);
  assert.equal(state.emergency.status, 'active');
  assert.equal(state.history.length, 3);
});
test('identidades ambíguas não podem receber cargos ou restrições', () => {
  const a = { id: lid, phoneNumber: pn }, b = { id: pn };
  assert.throws(() => verifiedIds({ participants: [a, b] }, a), /ambígua/);
});
test('cargos têm allowlist e não autorizam ações em massa', async () => {
  const service = createGovernance({ model: createMemoryModel() });
  await assert.rejects(service.configure(group, pn, { action: 'role', name: 'Cargo', permissions: ['promote'] }, [lid]), /inválidos/);
  await service.configure(group, pn, { action: 'role', name: 'Auxiliar', permissions: ['mute'] }, [lid]);
  assert.equal(await service.permits(group, [lid], 'mute', 'individual'), true);
  assert.equal(await service.permits(group, [lid], 'mute', 'mass'), false);
  assert.equal(await service.permits('67890@g.us', [lid], 'mute', 'individual'), false);
  await service.configure(group, pn, { action: 'remove-role', id: (await service.read(group)).roles[0].id });
  assert.equal(await service.permits(group, [lid], 'mute', 'individual'), false);
});
test('emergência expira e comandos de recuperação permanecem acessíveis', async () => {
  let clock = Date.now();
  const service = createGovernance({ model: createMemoryModel(), now: () => clock });
  await service.configure(group, pn, { action: 'emergency', minutes: 1 });
  assert.equal(await service.blocked(group, [lid], 'ping'), true);
  assert.equal(await service.blocked(group, [lid], 'desmute'), false);
  clock += 60001;
  assert.equal(await service.blocked(group, [lid], 'ping'), false);
  await assert.rejects(service.configure(group, pn, { action: 'block', command: 'desmute' }), /protegido/);
});
test('bloqueio por membro e aliases usam a fonte central', async () => {
  const service = createGovernance({ model: createMemoryModel() });
  await service.configure(group, pn, { action: 'block', command: 'ping' }, [lid]);
  assert.equal(await service.blocked(group, [lid], 'ping'), true);
  assert.equal(await service.blocked(group, [pn], 'ping'), false);
  const catalog = require('../../src/services/tico-commands/public-catalog').getPublicCommandCatalog();
  for (const entry of catalog.commands) for (const alias of entry.aliases) {
    assert.equal(canonicalCommand(alias), entry.command.replace(/^\//u, ''), alias);
  }
});

test('cache de triagem deduplica leitura e invalida apos mutacao; acesso decisivo le estado atual', async () => {
  const model = createMemoryModel(); let reads = 0; let clock = Date.now();
  const find = model.findOne; model.findOne = filter => { reads++; return find(filter); };
  const service = createGovernance({ model, now: () => clock });
  await Promise.all([service.readCached(group), service.readCached(group), service.readCached(group)]);
  assert.equal(reads, 1);
  await service.restrict(group, [pn,lid]);
  assert.equal(await service.mayHave(group,[pn]),true);
  const restarted = createGovernance({ model, now: () => clock });
  await restarted.revoke(group,[pn,lid]);
  assert.equal(await service.has(group,[pn,lid]),false);
  clock += 2001;
  assert.equal(await service.mayHave(group,[pn,lid]),false);
});
test('PN reaproveitado nao pune ou concede cargo a um LID diferente', async () => {
  const other = '777777777777@lid';
  const service = createGovernance({ model: createMemoryModel() });
  await service.restrict(group,[pn,lid]);
  await service.configure(group,pn,{action:'role',name:'Auxiliar',permissions:['mute']},[pn,lid]);
  await service.configure(group,pn,{action:'block',command:'ping'},[pn,lid]);
  assert.equal(await service.mayHave(group,[pn,other]),true,'triagem ampla, sem concessao');
  assert.equal(await service.has(group,[pn,other]),false);
  assert.equal(await service.permits(group,[pn,other],'mute','individual'),false);
  assert.equal(await service.blocked(group,[pn,other],'ping'),false);
  assert.equal(await service.revoke(group,[pn,other]),false);
  assert.equal(await service.has(group,[pn,lid]),true);
  const id=(await service.read(group)).restrictions[0].id;
  assert.equal(await service.revokeById(group,id,pn),true);
  assert.equal(await service.revokeById(group,id,pn),true);
  assert.equal(await service.has(group,[pn,lid]),false);
});
test('emergencia protege operacoes de moderacao e tambem bloqueia comandos nao documentados', async () => {
  const service = createGovernance({ model: createMemoryModel() });
  await service.configure(group,pn,{action:'emergency',minutes:1});
  assert.equal(await service.blocked(group,[lid],'rmfig'),false);
  assert.equal(await service.blocked(group,[lid],'ban'),false);
  assert.equal(await service.blocked(group,[lid],'callback-interno'),true);
  await assert.rejects(service.configure(group,pn,{action:'block',command:'rmfig'}));
});
test('metadata antiga que nao corresponde ao participante atual falha fechada', () => {
  const old={id:lid,phoneNumber:pn};
  assert.throws(()=>verifiedIds({participants:[{id:lid,phoneNumber:'5511999999998@s.whatsapp.net'}]}, old));
});
