'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  criarServicoEquipaTecnicas,
  calcularEspacosTecnica,
} = require('../../../../src/utils/games/tico-creatures/equipa-tecnicas');

function criarQuery(valor) {
  return { lean: async () => valor };
}

function corresponde(documento, filtro) {
  return Object.entries(filtro).every(([chave, valor]) => {
    if (valor && typeof valor === 'object' && Array.isArray(valor.$in)) {
      return valor.$in.includes(documento[chave] ?? null);
    }
    return documento[chave] === valor;
  });
}

function criarModelos({ criaturas = [] } = {}) {
  const estado = {
    criaturas: structuredClone(criaturas),
    colecoes: [],
  };

  const CreatureModel = {
    findOne(filtro) {
      return criarQuery(estado.criaturas.find(item => corresponde(item, filtro)) || null);
    },
    find(filtro) {
      return criarQuery(estado.criaturas.filter(item =>
        Object.entries(filtro).every(([chave, valor]) => {
          if (valor && typeof valor === 'object' && Array.isArray(valor.$in)) {
            return valor.$in.includes(item[chave]);
          }
          return item[chave] === valor;
        })
      ));
    },
    findOneAndUpdate(filtro, update) {
      const documento = estado.criaturas.find(item => corresponde(item, filtro));
      if (!documento) return criarQuery(null);
      Object.assign(documento, structuredClone(update.$set || {}));
      for (const [campo, valor] of Object.entries(update.$inc || {})) {
        documento[campo] = (Number(documento[campo]) || 0) + valor;
      }
      return criarQuery(structuredClone(documento));
    },
  };

  const CollectionModel = {
    findOne(filtro) {
      return criarQuery(estado.colecoes.find(item => corresponde(item, filtro)) || null);
    },
    async create(dados) {
      const existente = estado.colecoes.find(item =>
        item.ownerKey === dados.ownerKey && item.groupId === dados.groupId
      );
      if (existente) {
        const error = new Error('duplicate');
        error.code = 11000;
        throw error;
      }
      const documento = {
        ...structuredClone(dados),
        teamCreatureIds: [],
        companionCreatureId: null,
        revision: 0,
      };
      estado.colecoes.push(documento);
      return structuredClone(documento);
    },
    findOneAndUpdate(filtro, update) {
      const documento = estado.colecoes.find(item => corresponde(item, filtro));
      if (!documento) return criarQuery(null);
      Object.assign(documento, structuredClone(update.$set || {}));
      for (const [campo, valor] of Object.entries(update.$inc || {})) {
        documento[campo] = (Number(documento[campo]) || 0) + valor;
      }
      return criarQuery(structuredClone(documento));
    },
  };

  return { estado, CreatureModel, CollectionModel };
}

function criarCriaturas() {
  const base = {
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: 'grupo@g.us',
    level: 1,
    xp: 0,
    progressionRevision: 0,
    learnedTechniqueIds: [
      'tc_impacto_basico',
      'ability_cendril_brasa_guardada',
    ],
    equippedTechniqueIds: [
      'tc_impacto_basico',
      'ability_cendril_brasa_guardada',
    ],
  };
  return [
    { ...base, creatureId: 'c1', speciesId: 'tc_chama_cendril' },
    { ...base, creatureId: 'c2', speciesId: 'tc_chama_fulgorim' },
    { ...base, creatureId: 'c3', speciesId: 'tc_mare_lutrim' },
    { ...base, creatureId: 'c4', speciesId: 'tc_mare_nacoral' },
    { ...base, creatureId: 'fora', ownerKey: '5511888888888@s.whatsapp.net', speciesId: 'tc_chama_cendril' },
  ];
}

const contexto = {
  ownerKey: '5511999999999@s.whatsapp.net',
  groupId: 'grupo@g.us',
};

test('equipa aceita três criaturas próprias e rejeita uma quarta ou de outro proprietário', async () => {
  const modelos = criarModelos({ criaturas: criarCriaturas() });
  const servico = criarServicoEquipaTecnicas(modelos);

  assert.equal((await servico.adicionarCriatura({ ...contexto, creatureId: 'c1' })).status, 'ADDED');
  assert.equal((await servico.adicionarCriatura({ ...contexto, creatureId: 'c2' })).status, 'ADDED');
  assert.equal((await servico.adicionarCriatura({ ...contexto, creatureId: 'c3' })).status, 'ADDED');
  assert.equal((await servico.adicionarCriatura({ ...contexto, creatureId: 'c4' })).status, 'TEAM_FULL');
  assert.equal((await servico.adicionarCriatura({ ...contexto, creatureId: 'fora' })).status, 'CREATURE_NOT_FOUND');

  const resultado = await servico.consultarEquipe(contexto);
  assert.deepEqual(resultado.team.map(item => item.creatureId), ['c1', 'c2', 'c3']);
  assert.equal(resultado.collection.revision, 3);
});

test('companheiro só pode ser um membro da equipa e é limpo ao remover o indivíduo', async () => {
  const modelos = criarModelos({ criaturas: criarCriaturas() });
  const servico = criarServicoEquipaTecnicas(modelos);

  assert.equal((await servico.definirCompanheiro({ ...contexto, creatureId: 'c1' })).status, 'NOT_IN_TEAM');
  await servico.adicionarCriatura({ ...contexto, creatureId: 'c1' });
  assert.equal((await servico.definirCompanheiro({ ...contexto, creatureId: 'c1' })).status, 'COMPANION_SET');
  assert.equal((await servico.removerCriatura({ ...contexto, creatureId: 'c1' })).status, 'REMOVED');

  const resultado = await servico.consultarEquipe(contexto);
  assert.deepEqual(resultado.team, []);
  assert.equal(resultado.companionCreatureId, null);
});

test('adicionar duas vezes a mesma criatura não duplica a equipa', async () => {
  const modelos = criarModelos({ criaturas: criarCriaturas() });
  const servico = criarServicoEquipaTecnicas(modelos);

  const resultados = await Promise.all([
    servico.adicionarCriatura({ ...contexto, creatureId: 'c1' }),
    servico.adicionarCriatura({ ...contexto, creatureId: 'c1' }),
  ]);
  assert.ok(resultados.some(item => item.status === 'ADDED'));
  assert.ok(resultados.some(item => item.status === 'ALREADY_IN_TEAM'));

  const equipa = await servico.consultarEquipe(contexto);
  assert.deepEqual(equipa.team.map(item => item.creatureId), ['c1']);
});

test('técnicas consultadas são as aprendidas e a alteração usa revisão CAS', async () => {
  const modelos = criarModelos({ criaturas: criarCriaturas() });
  const servico = criarServicoEquipaTecnicas(modelos);
  const consulta = await servico.consultarTecnicas({ ...contexto, creatureId: 'c1' });

  assert.equal(consulta.status, 'OK');
  assert.equal(consulta.tecnicas.length, 2);
  assert.equal(consulta.equippedCount, 2);

  const moveId = 'ability_cendril_brasa_guardada';
  assert.equal((await servico.desequiparTecnica({
    ...contexto, creatureId: 'c1', techniqueId: moveId,
  })).status, 'UNEQUIPPED');

  assert.equal((await servico.equiparTecnica({
    ...contexto, creatureId: 'c1', techniqueId: moveId,
  })).status, 'EQUIPPED');

  assert.equal((await servico.equiparTecnica({
    ...contexto, creatureId: 'c1', techniqueId: 'ability_fulgorim_po_de_cinza',
  })).status, 'SPECIES_NOT_COMPATIBLE');

  assert.equal((await servico.equiparTecnica({
    ...contexto, creatureId: 'c1', techniqueId: 'tc_nao_existe',
  })).status, 'TECHNIQUE_NOT_FOUND');

  const atualizada = modelos.estado.criaturas.find(item => item.creatureId === 'c1');
  assert.equal(atualizada.progressionRevision, 2);
  assert.deepEqual(atualizada.equippedTechniqueIds, [
    'tc_impacto_basico',
    'ability_cendril_brasa_guardada',
  ]);
});

test('limites de espaços de técnica seguem os marcos de nível definidos', () => {
  assert.equal(calcularEspacosTecnica(1), 2);
  assert.equal(calcularEspacosTecnica(24), 2);
  assert.equal(calcularEspacosTecnica(25), 3);
  assert.equal(calcularEspacosTecnica(39), 3);
  assert.equal(calcularEspacosTecnica(40), 4);
});
