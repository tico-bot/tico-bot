'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CarteiraGrupo = require('../../src/models/CarteiraGrupo');
const { hojeStr } = require('../../src/utils/tempo');

test('uses the documented XP thresholds at exact level boundaries', () => {
  assert.equal(CarteiraGrupo.xpParaLevel(1), 0);
  assert.equal(CarteiraGrupo.xpParaLevel(2), 80);
  assert.equal(CarteiraGrupo.xpParaLevel(3), 211);
  assert.equal(CarteiraGrupo.levelFromXp(0), 1);
  assert.equal(CarteiraGrupo.levelFromXp(79), 1);
  assert.equal(CarteiraGrupo.levelFromXp(80), 2);
  assert.equal(CarteiraGrupo.levelFromXp(210), 2);
  assert.equal(CarteiraGrupo.levelFromXp(211), 3);
});

test('every tested threshold starts the matching level with zero progress', () => {
  for (let level = 2; level <= 200; level++) {
    const threshold = CarteiraGrupo.xpParaLevel(level);
    assert.equal(CarteiraGrupo.levelFromXp(threshold), level, `threshold for level ${level}`);
    assert.equal(CarteiraGrupo.levelFromXp(threshold - 1), level - 1, `XP just before level ${level}`);
  }
});

test('incrementXp counts messages and records the daily group XP atomically', async () => {
  let chamada;
  const carteira = {
    _id: 'carteira-teste',
    xp: 5,
    level: 1,
    mensagens: 1,
    toObject() {
      return { xp: this.xp, level: this.level, mensagens: this.mensagens };
    },
  };
  const modeloFalso = {
    async findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamada = { filtro, atualizacao, opcoes };
      return carteira;
    },
    async updateOne() {},
  };

  const resultado = await CarteiraGrupo.incrementXp.call(
    modeloFalso,
    'usuario@s.whatsapp.net',
    'grupo@g.us',
    5
  );

  assert.deepEqual(chamada.filtro, {
    idWhatsApp: 'usuario@s.whatsapp.net',
    idGrupo: 'grupo@g.us',
  });
  assert.equal(chamada.atualizacao.$inc.xp, 5);
  assert.equal(chamada.atualizacao.$inc.mensagens, 1);
  const chaveHistorico = `xpHistory.${hojeStr()}`;
  assert.equal(chamada.atualizacao.$inc[chaveHistorico], 5);
  assert.deepEqual(chamada.opcoes, { upsert: true, returnDocument: 'after' });
  assert.equal(resultado.mensagens, 1);
});

test('XP/níveis da carteira começam desativados por padrão', () => {
  const carteira = new CarteiraGrupo({
    idWhatsApp: 'usuario@s.whatsapp.net',
    idGrupo: 'grupo@g.us',
  });
  assert.equal(carteira.config.xpAtivo, false);
});

test('cópia de XP da carteira mantém o estado explicitamente ativado', () => {
  const carteira = new CarteiraGrupo({
    idWhatsApp: 'usuario@s.whatsapp.net',
    idGrupo: 'grupo@g.us',
    config: { xpAtivo: true },
  });
  assert.equal(carteira.config.xpAtivo, true);
});

test('schema permite persistir os campos usados pelo sistema de roubo e polícia', () => {
  for (const campo of [
    'ultimoRouboBanco',
    'prestoAte',
    'imunidadeRouboAte',
    'lastRobbedBy',
    'lastRobbedAmount',
    'lastRobbedAt',
    'ultimaPolicia',
  ]) {
    assert.ok(CarteiraGrupo.schema.path(campo), `campo ${campo} deve existir no schema`);
  }
});


test('schema guarda o abrigo de personagens dentro da carteira do grupo', () => {
  const abrigo = CarteiraGrupo.schema.path('petShelter');
  assert.ok(abrigo, 'petShelter deve existir em CarteiraGrupo');
  for (const campo of ['isSheltered', 'shelteredPet', 'leftAt']) {
    assert.ok(abrigo.schema.path(campo), `petShelter.${campo} deve existir no schema`);
  }
});


test('pet collection stores several characters and all evolution attributes', () => {
  const wallet = new CarteiraGrupo({
    idWhatsApp: '5511999999999@s.whatsapp.net',
    idGrupo: '120363000000000000@g.us',
    pet: {
      petId: 'active-pet', type: 'lula', name: 'Lula', rarity: 'LENDÁRIO',
      xpMult: 2, pontMult: 2, health: 87, hygiene: 76,
      accessories: ['coroa'], skills: ['Truques'],
    },
    pets: [
      { petId: 'active-pet', type: 'lula', name: 'Lula', rarity: 'LENDÁRIO', xpMult: 2, pontMult: 2, health: 87, hygiene: 76 },
      { petId: 'pet-2', type: 'arrogante', name: 'Arrogante', rarity: 'COMUM' },
    ],
  });

  assert.equal(wallet.pet.xpMult, 2);
  assert.equal(wallet.pet.pontMult, 2);
  assert.equal(wallet.pet.health, 87);
  assert.equal(wallet.pet.hygiene, 76);
  assert.deepEqual(wallet.pet.accessories, ['coroa']);
  assert.equal(wallet.pets.length, 2);
  assert.equal(wallet.pets[1].petId, 'pet-2');
});

test('schema persiste atributos RPG individuais e histórico de batalhas dos pets', () => {
  const wallet = new CarteiraGrupo({
    idWhatsApp: '5511999999999@s.whatsapp.net',
    idGrupo: '120363000000000000@g.us',
    pet: {
      petId: 'rpg-pet', type: 'oruam', name: 'Oruam', rarity: 'RARO',
      attack: 88, defense: 44, speed: 93, ability: 'Ritmo Acelerado',
      battlesWon: 4, battlesLost: 2, battlesDrawn: 3,
    },
  });

  assert.equal(wallet.pet.attack, 88);
  assert.equal(wallet.pet.defense, 44);
  assert.equal(wallet.pet.speed, 93);
  assert.equal(wallet.pet.ability, 'Ritmo Acelerado');
  assert.equal(wallet.pet.battlesWon, 4);
  assert.equal(wallet.pet.battlesLost, 2);
  assert.equal(wallet.pet.battlesDrawn, 3);
});

test('schema persiste treinamento de pet com data final e recompensa', () => {
  const inicio = new Date('2026-12-03T12:00:00.000Z');
  const fim = new Date('2026-12-03T13:00:00.000Z');
  const wallet = new CarteiraGrupo({
    idWhatsApp: '5511999999999@s.whatsapp.net',
    idGrupo: '120363000000000000@g.us',
    petTraining: {
      trainingId: 'treino-1', petId: 'rpg-pet', petName: 'Oruam',
      startedAt: inicio, endsAt: fim, rewardXp: 120,
    },
  });

  assert.equal(wallet.petTraining.trainingId, 'treino-1');
  assert.equal(wallet.petTraining.petId, 'rpg-pet');
  assert.equal(wallet.petTraining.rewardXp, 120);
  assert.equal(wallet.petTraining.endsAt.getTime(), fim.getTime());
});

test('registra mensagens do grupo mesmo quando o XP está desativado', async () => {
  let chamada;
  const carteira = {
    mensagens: 8,
    nome: 'Nome antigo',
  };
  const modeloFalso = {
    async findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamada = { filtro, atualizacao, opcoes };
      carteira.mensagens += atualizacao.$inc.mensagens;
      carteira.nome = atualizacao.$set?.nome || carteira.nome;
      return carteira;
    },
  };

  const resultado = await CarteiraGrupo.incrementarMensagem.call(
    modeloFalso,
    'usuario@lid',
    'grupo@g.us',
    'Nome atualizado',
  );

  assert.deepEqual(chamada.filtro, {
    idWhatsApp: 'usuario@lid',
    idGrupo: 'grupo@g.us',
  });
  assert.deepEqual(chamada.atualizacao, {
    $inc: { mensagens: 1 },
    $set: { nome: 'Nome atualizado' },
  });
  assert.deepEqual(chamada.opcoes, { upsert: true, returnDocument: 'after' });
  assert.equal(resultado.mensagens, 9);
});

test('não tenta contar mensagem de carteira sem identidade ou grupo', async () => {
  const modeloFalso = {
    async findOneAndUpdate() {
      throw new Error('não deveria executar');
    },
  };
  assert.equal(await CarteiraGrupo.incrementarMensagem.call(modeloFalso, null, 'grupo@g.us'), null);
  assert.equal(await CarteiraGrupo.incrementarMensagem.call(modeloFalso, 'usuario@lid', null), null);
});
