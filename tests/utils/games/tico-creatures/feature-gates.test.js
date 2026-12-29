'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarSistemaEncontros } = require('../../../../src/utils/games/tico-creatures/encontros');
const { criarServicoProgressao } = require('../../../../src/utils/games/tico-creatures/progressao-service');
const { criarServicoEquipaTecnicas } = require('../../../../src/utils/games/tico-creatures/equipa-tecnicas');
const { criarServicoBatalha } = require('../../../../src/utils/games/tico-creatures/batalha-service');

const GROUP = 'feature-gate-test@g.us';
const OWNER = '5511999999999@s.whatsapp.net';
const OPPONENT = '5511888888888@s.whatsapp.net';

function modeloProibido() {
  return new Proxy({}, {
    get() {
      return () => {
        throw new Error('A operação tentou aceder à persistência antes de validar a feature flag.');
      };
    },
  });
}

test('exploração e captura validam novamente a flag dentro do caso de uso', async () => {
  const sistema = criarSistemaEncontros({
    EncounterModel: modeloProibido(),
    CreatureModel: modeloProibido(),
    isEnabled: () => false,
  });

  assert.equal(await sistema.consultarEncontro(GROUP), null);
  assert.equal((await sistema.criarEncontro(GROUP)).status, 'FEATURE_DISABLED');
  assert.equal((await sistema.sintonizar({
    encounterId: 'encounter-test',
    groupId: GROUP,
    ownerKey: OWNER,
    requestId: 'request-test',
  })).status, 'FEATURE_DISABLED');
});

test('treino, resgate e distribuição validam novamente a flag antes de consultar ou alterar dados', async () => {
  const proibido = modeloProibido();
  const service = criarServicoProgressao({ reserveOwnership: async (_targets, callback) => callback(null),
    CreatureModel: proibido,
    TrainingModel: proibido,
    RewardModel: proibido,
    isEnabled: () => false,
  });
  const contexto = { ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-test' };

  assert.equal((await service.iniciarTreino(contexto)).status, 'FEATURE_DISABLED');
  assert.equal((await service.resgatarTreino(contexto)).status, 'FEATURE_DISABLED');
  assert.equal((await service.distribuirPontos({
    ...contexto,
    attribute: 'attack',
    amount: 1,
  })).status, 'FEATURE_DISABLED');
});

test('equipa, companheiro e técnicas validam novamente a flag dentro do serviço', async () => {
  const proibido = modeloProibido();
  const service = criarServicoEquipaTecnicas({
    CreatureModel: proibido,
    CollectionModel: proibido,
    isEnabled: () => false,
  });
  const contexto = { ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-test' };

  assert.equal((await service.adicionarCriatura(contexto)).status, 'FEATURE_DISABLED');
  assert.equal((await service.removerCriatura(contexto)).status, 'FEATURE_DISABLED');
  assert.equal((await service.definirCompanheiro(contexto)).status, 'FEATURE_DISABLED');
  assert.equal((await service.equiparTecnica({
    ...contexto,
    techniqueId: 'tc_impacto_basico',
    action: 'EQUIP',
  })).status, 'FEATURE_DISABLED');
});

test('desafio, aceite, recusa, consulta dinâmica e acção validam novamente a flag no serviço PvP', async () => {
  const service = criarServicoBatalha({ reserveOwnership: async (_targets, callback) => callback(null),
    BattleModel: modeloProibido(),
    snapshots: { prepararEquipe: async () => { throw new Error('Não deveria preparar snapshots.'); } },
    isEnabled: () => false,
  });

  assert.equal((await service.criarDesafio({
    groupId: GROUP,
    challengerKey: OWNER,
    opponentKey: OPPONENT,
  })).status, 'FEATURE_DISABLED');
  assert.equal((await service.aceitarDesafio({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId: 'battle-test',
  })).status, 'FEATURE_DISABLED');
  assert.equal((await service.recusarDesafio({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId: 'battle-test',
  })).status, 'FEATURE_DISABLED');
  assert.equal((await service.consultarBatalha({
    groupId: GROUP,
    ownerKey: OWNER,
    battleId: 'battle-test',
  })).status, 'FEATURE_DISABLED');
  assert.equal((await service.submeterAcao({
    groupId: GROUP,
    ownerKey: OWNER,
    type: 'GUARD',
  })).status, 'FEATURE_DISABLED');
});

test('política assíncrona negativa também bloqueia antes de persistir', async () => {
  const denied = async () => false;
  const models = modeloProibido();
  const encounters = criarSistemaEncontros({ EncounterModel: models, CreatureModel: models, isEnabled: denied });
  const training = criarServicoProgressao({ reserveOwnership: async (_targets, callback) => callback(null), CreatureModel: models, TrainingModel: models, RewardModel: models, isEnabled: denied });
  const team = criarServicoEquipaTecnicas({ CreatureModel: models, CollectionModel: models, isEnabled: denied });
  const battle = criarServicoBatalha({ reserveOwnership: async (_targets, callback) => callback(null), BattleModel: models, isEnabled: denied });
  assert.equal((await encounters.criarEncontro(GROUP)).status, 'FEATURE_DISABLED');
  assert.equal((await training.iniciarTreino({ ownerKey: OWNER, groupId: GROUP, creatureId: 'x' })).status, 'FEATURE_DISABLED');
  assert.equal((await team.definirCompanheiro({ ownerKey: OWNER, groupId: GROUP, creatureId: 'x' })).status, 'FEATURE_DISABLED');
  assert.equal((await battle.submeterAcao({ ownerKey: OWNER, groupId: GROUP, type: 'GUARD' })).status, 'FEATURE_DISABLED');
});
