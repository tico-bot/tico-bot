'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  criarServicoBatalha,
  DURACAO_CONVITE_MS,
  DURACAO_TURNO_MS,
} = require('../../../../src/utils/games/tico-creatures/batalha-service');

const CHALLENGER = '5511999999999@s.whatsapp.net';
const OPPONENT = '5511888888888@s.whatsapp.net';
const GROUP = 'grupo@g.us';

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function query(read) {
  return {
    lean: async () => clone(await read()),
    then(resolve, reject) {
      return Promise.resolve().then(read).then(value => clone(value)).then(resolve, reject);
    },
    sort() { return this; },
    limit() { return this; },
  };
}

function readPath(document, path) {
  const partes = path.split('.');
  let valores = [document];
  for (const parte of partes) {
    valores = valores.flatMap(valor => {
      if (valor === null || valor === undefined) return [undefined];
      if (Array.isArray(valor)) {
        if (/^\d+$/u.test(parte)) return [valor[Number(parte)]];
        return valor.map(item => item?.[parte]);
      }
      return [valor[parte]];
    });
  }
  return valores.length === 1 ? valores[0] : valores;
}

function igual(a, b) {
  if (a instanceof Date || b instanceof Date) {
    return new Date(a).getTime() === new Date(b).getTime();
  }
  return a === b;
}

function corresponde(documento, filtro) {
  return Object.entries(filtro).every(([campo, esperado]) => {
    const actual = readPath(documento, campo);
    if (esperado && typeof esperado === 'object' && !Array.isArray(esperado) && !(esperado instanceof Date)) {
      if ('$in' in esperado) {
        const valores = Array.isArray(actual) ? actual : [actual];
        return valores.some(valor => esperado.$in.some(item => igual(valor, item)));
      }
      if ('$ne' in esperado) {
        const valores = Array.isArray(actual) ? actual : [actual];
        return valores.every(valor => !igual(valor, esperado.$ne));
      }
      if ('$exists' in esperado) return (actual !== undefined) === esperado.$exists;
      if ('$lte' in esperado) return actual !== undefined && new Date(actual).getTime() <= new Date(esperado.$lte).getTime();
      if ('$lt' in esperado) return actual !== undefined && new Date(actual).getTime() < new Date(esperado.$lt).getTime();
      if ('$gt' in esperado) return actual !== undefined && new Date(actual).getTime() > new Date(esperado.$gt).getTime();
      return false;
    }
    if (Array.isArray(actual)) return actual.some(valor => igual(valor, esperado));
    return igual(actual, esperado);
  });
}

function definirPath(documento, path, value) {
  const partes = path.split('.');
  let atual = documento;
  while (partes.length > 1) {
    const parte = partes.shift();
    atual[parte] ??= {};
    atual = atual[parte];
  }
  atual[partes[0]] = clone(value);
}

function aplicarUpdate(documento, update) {
  for (const [campo, valor] of Object.entries(update.$set || {})) {
    definirPath(documento, campo, valor);
  }
  for (const [campo, valor] of Object.entries(update.$inc || {})) {
    definirPath(documento, campo, (readPath(documento, campo) || 0) + valor);
  }
  for (const [campo, valor] of Object.entries(update.$push || {})) {
    const atual = readPath(documento, campo);
    const lista = Array.isArray(atual) ? atual : [];
    const proximo = clone(lista);
    if (valor && typeof valor === 'object' && '$each' in valor) {
      proximo.push(...clone(valor.$each));
    } else {
      proximo.push(clone(valor));
    }
    definirPath(documento, campo, proximo);
  }
}

function criarBattleModel() {
  const documentos = [];
  return {
    documentos,
    findOne(filtro) {
      return query(() => documentos.find(item => corresponde(item, filtro)) || null);
    },
    find(filtro) {
      return query(() => documentos.filter(item => corresponde(item, filtro)));
    },
    async create(dados) {
      const ativos = documentos.filter(item => item.activeSlot && item.groupId === dados.groupId);
      if (ativos.some(item => item.participantKeys.some(key => dados.participantKeys.includes(key)))) {
        const error = new Error('duplicate active participant');
        error.code = 11000;
        throw error;
      }
      if (dados.requestId && documentos.some(item =>
        item.groupId === dados.groupId &&
        item.challengerKey === dados.challengerKey &&
        item.requestId === dados.requestId
      )) {
        const error = new Error('duplicate request');
        error.code = 11000;
        throw error;
      }
      const novo = {
        revision: 0,
        actions: [],
        history: [],
        missedTurns: { challenger: 0, opponent: 0 },
        ...clone(dados),
        createdAt: new Date('2026-12-16T12:00:00.000Z'),
      };
      documentos.push(novo);
      return clone(novo);
    },
    findOneAndUpdate(filtro, update) {
      return query(() => {
        const documento = documentos.find(item => corresponde(item, filtro));
        if (!documento) return null;
        aplicarUpdate(documento, update);
        return documento;
      });
    },
  };
}

function combatant({ creatureId, affinity = 'Chama', moveId = 'tc_impacto_basico' }) {
  return {
    creatureId,
    speciesId: 'tc_chama_cendril',
    nickname: creatureId,
    level: 1,
    affinity,
    stats: { vigor: 50, attack: 60, defense: 45, agility: 50 },
    maxVigor: 50,
    vigor: 50,
    defeated: false,
    effects: [],
    techniques: [{
      moveId,
      name: 'Impacto Básico',
      affinity: 'Neutra',
      category: 'OFFENSIVE',
      power: 20,
      priority: 0,
      cooldownTurns: 0,
      cooldownRemaining: 0,
    }],
  };
}

function criarAmbiente({ now = new Date('2026-12-16T12:00:00.000Z'), sizes = {} } = {}) {
  let agora = new Date(now);
  const BattleModel = criarBattleModel();
  const snapshots = {
    prepararEquipe: async ({ ownerKey }) => {
      const tamanho = sizes[ownerKey] || 1;
      return {
        status: 'OK',
        team: Array.from({ length: tamanho }, (_, indice) =>
          combatant({
            creatureId: (ownerKey === CHALLENGER ? 'c' : 'o') + (indice + 1),
            affinity: ownerKey === CHALLENGER ? 'Chama' : 'Flora',
          })
        ),
      };
    },
  };
  const service = criarServicoBatalha({ reserveOwnership: async (_targets, callback) => callback(null),
    BattleModel,
    snapshots,
    agora: () => agora,
    uuid: (() => {
      let numero = 0;
      return () => 'battle-id-' + (++numero);
    })(),
  });
  return {
    BattleModel,
    service,
    now: () => new Date(agora),
    advance: ms => { agora = new Date(agora.getTime() + ms); },
  };
}

async function criarEIniciar(env, extra = {}) {
  const desafio = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
    requestId: extra.requestId || 'message-1',
  });
  const aceite = await env.service.aceitarDesafio({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId: desafio.battle.battleId,
  });
  return { desafio, aceite, battleId: desafio.battle.battleId };
}

test('convite, aceite e primeira ronda persistem com acções ocultas e resolução única', async () => {
  const env = criarAmbiente();
  const { desafio, aceite, battleId } = await criarEIniciar(env);

  assert.equal(desafio.status, 'CREATED');
  assert.equal(aceite.status, 'ACCEPTED');
  assert.equal(aceite.battle.status, 'WAITING_ACTIONS');
  assert.equal(aceite.battle.turnNumber, 1);
  assert.equal(DURACAO_CONVITE_MS, 120000);
  assert.equal(DURACAO_TURNO_MS, 60000);

  const primeira = await env.service.submeterAcao({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    type: 'MOVE',
    value: 1,
  });
  assert.equal(primeira.status, 'ACTION_RECORDED');
  assert.equal(primeira.battle.actionCount, 1);
  assert.equal(primeira.battle.actionSubmitted, true);
  assert.equal('actions' in primeira.battle, false);

  const repetida = await env.service.submeterAcao({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    type: 'MOVE',
    value: 1,
  });
  assert.equal(repetida.status, 'ALREADY_SUBMITTED');
  assert.equal(env.BattleModel.documentos[0].actions.length, 1);

  const segunda = await env.service.submeterAcao({
    groupId: GROUP,
    ownerKey: OPPONENT,
    type: 'GUARD',
  });
  assert.equal(segunda.status, 'TURN_RESOLVED');
  assert.equal(segunda.battle.turnNumber, 2);
  assert.equal(segunda.battle.status, 'WAITING_ACTIONS');
  assert.equal(env.BattleModel.documentos[0].history.length, 1);
  assert.equal(env.BattleModel.documentos[0].actions.length, 0);

  const estado = await env.service.consultarBatalha({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    battleId,
  });
  assert.equal(estado.status, 'OK');
  assert.equal(estado.battle.lastEvents.length > 0, true);
});

test('o mesmo requestId não cria convites duplicados e um participante ocupado não pode aceitar outra reserva', async () => {
  const env = criarAmbiente();
  const primeiro = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
    requestId: 'unique-message',
  });
  const repetido = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
    requestId: 'unique-message',
  });
  const segundoDesafio = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: '5511777777777@s.whatsapp.net',
    requestId: 'second-message',
  });

  assert.equal(primeiro.status, 'CREATED');
  assert.equal(repetido.status, 'EXISTING');
  assert.equal(repetido.battle.battleId, primeiro.battle.battleId);
  assert.equal(segundoDesafio.status, 'PARTICIPANT_BUSY');
  assert.equal(env.BattleModel.documentos.length, 1);
});

test('não aceita adversário errado nem equipas de tamanhos diferentes', async () => {
  const env = criarAmbiente({ sizes: { [OPPONENT]: 2 } });
  const desafio = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
  });
  const utilizadorErrado = await env.service.aceitarDesafio({
    groupId: GROUP,
    ownerKey: '5511777777777@s.whatsapp.net',
    battleId: desafio.battle.battleId,
  });
  const equipasDesiguais = await env.service.aceitarDesafio({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId: desafio.battle.battleId,
  });

  assert.equal(utilizadorErrado.status, 'INVITE_NOT_FOUND');
  assert.equal(equipasDesiguais.status, 'TEAM_SIZE_MISMATCH');
  assert.equal(env.BattleModel.documentos[0].status, 'INVITED');
});

test('a desistência termina imediatamente e liberta os dois participantes', async () => {
  const env = criarAmbiente();
  const { battleId } = await criarEIniciar(env);
  const desistiu = await env.service.submeterAcao({
    groupId: GROUP,
    ownerKey: OPPONENT,
    type: 'SURRENDER',
  });

  assert.equal(desistiu.status, 'BATTLE_FINISHED');
  assert.equal(desistiu.battle.outcome, 'CHALLENGER_WIN');
  assert.equal(desistiu.battle.endReason, 'SURRENDER');
  assert.equal(env.BattleModel.documentos[0].activeSlot, false);

  const nova = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: '5511777777777@s.whatsapp.net',
    requestId: 'after-surrender',
  });
  assert.equal(nova.status, 'CREATED');
});

test('convite expirado liberta a vaga e não pode ser aceite', async () => {
  const env = criarAmbiente();
  const desafio = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
  });
  env.advance(DURACAO_CONVITE_MS + 1);
  const resultado = await env.service.aceitarDesafio({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId: desafio.battle.battleId,
  });

  assert.equal(resultado.status, 'INVITE_EXPIRED');
  assert.equal(env.BattleModel.documentos[0].status, 'EXPIRED');
  assert.equal(env.BattleModel.documentos[0].activeSlot, false);
});

test('dois turnos sem resposta de ambos encerram em empate ao consultar depois do prazo', async () => {
  const env = criarAmbiente();
  const { battleId } = await criarEIniciar(env);

  env.advance(DURACAO_TURNO_MS + 1);
  const primeiroPrazo = await env.service.consultarBatalha({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    battleId,
  });
  assert.equal(primeiroPrazo.battle.status, 'WAITING_ACTIONS');
  assert.equal(primeiroPrazo.battle.turnNumber, 2);

  env.advance(DURACAO_TURNO_MS + 1);
  const segundoPrazo = await env.service.consultarBatalha({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId,
  });
  assert.equal(segundoPrazo.battle.status, 'FINISHED');
  assert.equal(segundoPrazo.battle.outcome, 'DRAW');
  assert.equal(segundoPrazo.battle.endReason, 'BOTH_INACTIVE');
  assert.equal(env.BattleModel.documentos[0].activeSlot, false);
});

test('um jogador não pode consultar uma batalha de outro grupo', async () => {
  const env = criarAmbiente();
  const { battleId } = await criarEIniciar(env);
  const resultado = await env.service.consultarBatalha({
    groupId: 'outro@g.us',
    ownerKey: CHALLENGER,
    battleId,
  });
  assert.equal(resultado.status, 'NOT_FOUND');
});

test('a criação de um novo desafio liberta convites expirados sem exigir consulta manual', async () => {
  const env = criarAmbiente();
  await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
    requestId: 'expired-invite',
  });
  env.advance(DURACAO_CONVITE_MS + 1);

  const novo = await env.service.criarDesafio({
    groupId: GROUP,
    challengerKey: CHALLENGER,
    opponentKey: '5511777777777@s.whatsapp.net',
    requestId: 'new-invite',
  });

  assert.equal(novo.status, 'CREATED');
  assert.equal(env.BattleModel.documentos[0].status, 'EXPIRED');
  assert.equal(env.BattleModel.documentos[0].activeSlot, false);
});

test('dois prazos perdidos apenas pelo adversário terminam a batalha a favor do jogador activo', async () => {
  const env = criarAmbiente();
  const { battleId } = await criarEIniciar(env);

  const primeiraAcao = await env.service.submeterAcao({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    type: 'GUARD',
  });
  assert.equal(primeiraAcao.status, 'ACTION_RECORDED');

  env.advance(DURACAO_TURNO_MS + 1);
  const primeiraExpiracao = await env.service.consultarBatalha({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    battleId,
  });
  assert.equal(primeiraExpiracao.battle.turnNumber, 2);

  const segundaAcao = await env.service.submeterAcao({
    groupId: GROUP,
    ownerKey: CHALLENGER,
    type: 'GUARD',
  });
  assert.equal(segundaAcao.status, 'ACTION_RECORDED');

  env.advance(DURACAO_TURNO_MS + 1);
  const resultado = await env.service.consultarBatalha({
    groupId: GROUP,
    ownerKey: OPPONENT,
    battleId,
  });
  assert.equal(resultado.battle.status, 'FINISHED');
  assert.equal(resultado.battle.outcome, 'CHALLENGER_WIN');
  assert.equal(env.BattleModel.documentos[0].endReason, 'INACTIVITY');
});

test('chefão solo resolve com o mesmo motor e impede replay em outro turno e partida',async()=>{
 const env=criarAmbiente();const s=env.service;const c=await s.criarDesafio({groupId:GROUP,challengerKey:CHALLENGER,mode:'PVE',bossId:'eco',requestId:'solo'});
 assert.equal(c.status,'CREATED');assert.equal(c.battle.mode,'PVE');assert.equal(c.battle.status,'WAITING_ACTIONS');
 const a=await s.submeterAcao({groupId:GROUP,ownerKey:CHALLENGER,type:'MOVE',value:1,requestId:'turn-one'});assert.equal(a.status,'TURN_RESOLVED');assert.equal(a.battle.turnNumber,2);
 const r=await s.submeterAcao({groupId:GROUP,ownerKey:CHALLENGER,type:'MOVE',value:1,requestId:'turn-one'});assert.equal(r.status,'ACTION_REPLAY');assert.equal(env.BattleModel.documentos[0].history.length,1);
 await s.submeterAcao({groupId:GROUP,ownerKey:CHALLENGER,type:'SURRENDER',requestId:'give-up'});
 const novo=await s.criarDesafio({groupId:GROUP,challengerKey:CHALLENGER,mode:'PVE',bossId:'rocha',requestId:'solo2'});assert.equal(novo.status,'CREATED');
 assert.equal((await s.submeterAcao({groupId:GROUP,ownerKey:CHALLENGER,type:'SURRENDER',requestId:'give-up'})).status,'ACTION_REPLAY');assert.equal(env.BattleModel.documentos[1].status,'WAITING_ACTIONS');
});
test('dupla: convite explícito, vaga compartilhada, apenas dono da criatura ativa age e troca passa o controle',async()=>{
 const env=criarAmbiente();const s=env.service;const c=await s.criarDesafio({groupId:GROUP,challengerKey:CHALLENGER,opponentKey:OPPONENT,mode:'COOP',bossId:'rocha',requestId:'duo'});assert.equal(c.status,'CREATED');assert.equal(c.battle.status,'INVITED');
 assert.equal((await s.aceitarDesafio({groupId:'other@g.us',ownerKey:OPPONENT,battleId:c.battle.battleId})).status,'INVITE_NOT_FOUND');
 assert.equal((await s.criarDesafio({groupId:GROUP,challengerKey:OPPONENT,mode:'PVE',bossId:'eco'})).status,'PARTICIPANT_BUSY');
 const a=await s.aceitarDesafio({groupId:GROUP,ownerKey:OPPONENT,battleId:c.battle.battleId});assert.equal(a.status,'ACCEPTED');assert.equal(a.battle.canAct,false);assert.equal(a.battle.team.length,2);
 assert.equal((await s.submeterAcao({groupId:GROUP,ownerKey:OPPONENT,type:'MOVE',value:1,requestId:'wrong-turn'})).status,'ALLY_TURN');
 const swap=await s.submeterAcao({groupId:GROUP,ownerKey:CHALLENGER,type:'SWITCH',value:2,requestId:'swap'});assert.equal(swap.status,'TURN_RESOLVED');assert.equal(swap.battle.canAct,false);
 const ally=await s.submeterAcao({groupId:GROUP,ownerKey:OPPONENT,type:'MOVE',value:1,requestId:'ally-move'});assert.equal(ally.status,'TURN_RESOLVED');
 assert.equal((await s.consultarBatalha({groupId:GROUP,ownerKey:'5511777777777@s.whatsapp.net',battleId:c.battle.battleId})).status,'NOT_FOUND');
});
test('chefão de catálogo inválido não permite herança de protótipo',async()=>{const env=criarAmbiente();assert.equal((await env.service.criarDesafio({groupId:GROUP,challengerKey:CHALLENGER,mode:'PVE',bossId:'constructor'})).status,'BOSS_INVALID');});
