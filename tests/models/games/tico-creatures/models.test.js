'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Creature = require('../../../../src/models/games/tico-creatures/Creature');
const CreatureCollection = require('../../../../src/models/games/tico-creatures/CreatureCollection');
const models = require('../../../../src/models/games/tico-creatures');
const catalogo = require('../../../../src/config/tico-creatures');
const progressao = require('../../../../src/utils/games/tico-creatures');

function criarCriatura(overrides = {}) {
  return new Creature({
    speciesId: 'tc_chama_cendril',
    ownerKey: 'USUARIO@S.WHATSAPP.NET',
    groupId: 'GRUPO@G.US',
    ...overrides,
  });
}

async function validarFalha(documento, caminho) {
  await assert.rejects(
    documento.validate(),
    erro => erro?.name === 'ValidationError' && Boolean(erro.errors?.[caminho]),
    'a validação deve rejeitar o campo ' + caminho
  );
}

test('o modelo cria identidade individual sem aceder à base de dados', () => {
  const criatura = criarCriatura();

  assert.match(criatura.creatureId, /^[0-9a-f-]{36}$/iu);
  assert.equal(criatura.speciesId, 'tc_chama_cendril');
  assert.equal(criatura.ownerKey, 'usuario@s.whatsapp.net');
  assert.equal(criatura.groupId, 'grupo@g.us');
  assert.equal(criatura.level, 1);
  assert.equal(criatura.xp, 0);
  assert.equal(criatura.acquisitionMethod, 'CAPTURE');
  assert.equal(criatura.schemaVersion, 1);
});

test('cuidados são separados de Vigor de combate', () => {
  const criatura = criarCriatura();

  assert.equal(criatura.careState.health, 100);
  assert.equal(criatura.careState.energy, 100);
  assert.equal(criatura.careState.fullness, 100);
  assert.equal(criatura.careState.hygiene, 100);
  assert.equal(criatura.careState.happiness, 60);
  assert.equal(criatura.careState.vigor, undefined);
});

test('o nível é derivado do XP ao validar o documento', async () => {
  const criatura = criarCriatura({ xp: 558, level: 2 });
  await criatura.validate();

  assert.equal(criatura.level, 10);
});

test('o nível permanece limitado a 100 e preserva XP excedente', async () => {
  const criatura = criarCriatura({ xp: 33000 });
  await criatura.validate();

  assert.equal(criatura.level, 100);
  assert.equal(criatura.xp, 33000);
});

test('a espécie deve existir no catálogo estático', async () => {
  const criatura = criarCriatura({ speciesId: 'tc_especie_inexistente' });
  await validarFalha(criatura, 'speciesId');
});

test('pontos distribuídos não podem exceder os marcos de nível', async () => {
  const valida = criarCriatura({
    xp: 558,
    allocatedStats: { attack: 2 },
  });
  await valida.validate();
  assert.equal(valida.level, 10);

  const invalida = criarCriatura({
    xp: 558,
    allocatedStats: { attack: 3 },
  });
  await validarFalha(invalida, 'allocatedStats');
});

test('cada atributo individual respeita o limite de oito pontos', async () => {
  const criatura = criarCriatura({
    xp: 32868,
    allocatedStats: { vigor: 9 },
  });
  await validarFalha(criatura, 'allocatedStats.vigor');
});

test('técnicas equipadas devem estar aprendidas', async () => {
  const criatura = criarCriatura({
    learnedTechniqueIds: ['tech_cendril_brasa'],
    equippedTechniqueIds: ['tech_cendril_brasa', 'tech_outra'],
  });
  await validarFalha(criatura, 'equippedTechniqueIds');
});

test('a criatura não pode equipar mais de quatro técnicas', async () => {
  const ids = ['t1', 't2', 't3', 't4', 't5'];
  const criatura = criarCriatura({
    learnedTechniqueIds: ids,
    equippedTechniqueIds: ids,
  });
  await validarFalha(criatura, 'equippedTechniqueIds');
});

test('apelidos e estados de cuidado respeitam os limites do schema', async () => {
  const criatura = criarCriatura({
    nickname: 'C',
    careState: { health: 120 },
  });

  await validarFalha(criatura, 'nickname');
  await validarFalha(criatura, 'careState.health');
});

test('o modelo possui índices de identidade e consulta por proprietário/grupo', () => {
  const indexes = Creature.schema.indexes();

  assert.ok(indexes.some(([fields, options]) => fields.creatureId === 1 && options.unique === true));
  assert.ok(indexes.some(([fields]) =>
    fields.ownerKey === 1 && fields.groupId === 1 && fields.createdAt === -1
  ));
  assert.ok(indexes.some(([fields]) =>
    fields.ownerKey === 1 && fields.groupId === 1 && fields.speciesId === 1
  ));
});

test('a coleção inicia vazia e não duplica um documento por criatura', () => {
  const colecao = new CreatureCollection({
    ownerKey: 'USUARIO@S.WHATSAPP.NET',
    groupId: 'GRUPO@G.US',
  });

  assert.equal(colecao.ownerKey, 'usuario@s.whatsapp.net');
  assert.equal(colecao.groupId, 'grupo@g.us');
  assert.deepEqual(colecao.teamCreatureIds, []);
  assert.equal(colecao.companionCreatureId, null);
  assert.equal(colecao.revision, 0);
  assert.equal(CreatureCollection.schema.options.collection, 'tico_creature_collections');
});

test('a equipa aceita até três indivíduos distintos', async () => {
  const colecao = new CreatureCollection({
    ownerKey: 'usuario@s.whatsapp.net',
    groupId: 'grupo@g.us',
    teamCreatureIds: ['c1', 'c2', 'c3'],
    companionCreatureId: 'c2',
  });

  await colecao.validate();
  assert.equal(colecao.teamCreatureIds.length, 3);
});

test('a equipa rejeita mais de três indivíduos', async () => {
  const colecao = new CreatureCollection({
    ownerKey: 'usuario@s.whatsapp.net',
    groupId: 'grupo@g.us',
    teamCreatureIds: ['c1', 'c2', 'c3', 'c4'],
  });

  await validarFalha(colecao, 'teamCreatureIds');
});

test('a equipa rejeita IDs repetidos', async () => {
  const colecao = new CreatureCollection({
    ownerKey: 'usuario@s.whatsapp.net',
    groupId: 'grupo@g.us',
    teamCreatureIds: ['c1', 'c1'],
  });

  await validarFalha(colecao, 'teamCreatureIds');
});

test('o companheiro principal precisa ocupar um lugar na equipa', async () => {
  const colecao = new CreatureCollection({
    ownerKey: 'usuario@s.whatsapp.net',
    groupId: 'grupo@g.us',
    teamCreatureIds: ['c1', 'c2'],
    companionCreatureId: 'c3',
  });

  await validarFalha(colecao, 'companionCreatureId');
});

test('a coleção tem índice único por jogador e grupo', () => {
  const indexes = CreatureCollection.schema.indexes();

  assert.ok(indexes.some(([fields, options]) =>
    fields.ownerKey === 1 && fields.groupId === 1 && options.unique === true
  ));
});


test('os pontos de entrada expõem as APIs públicas dos três módulos', () => {
  assert.equal(models.Creature, Creature);
  assert.equal(models.CreatureCollection, CreatureCollection);
  assert.equal(catalogo.validarCatalogo().valido, true);
  assert.equal(typeof progressao.calcularProgressoCriatura, 'function');
});
