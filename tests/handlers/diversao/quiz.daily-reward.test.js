'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const carteiraService = require('../../../src/utils/carteira');
const { getTodayStr } = require('../../../src/handlers/diversao/missoes');
const { hojeStr } = require('../../../src/utils/tempo');
const { registrarAcertoDiarioQuiz, changeGold, handleQuiz, quizState } = require('../../../src/handlers/diversao/quiz');

const jogador = '5511999999999@s.whatsapp.net';
const grupo = '120363000000000000@g.us';

test('bônus diário é concedido ao terceiro acerto e não se repete no mesmo dia', async t => {
  const chamadasProgresso = [];
  const chamadasBonus = [];
  const resultadosBonus = [{ modifiedCount: 1 }, { modifiedCount: 0 }];
  const contagens = [3, 4];

  t.mock.method(CarteiraGrupo, 'findOneAndUpdate', async (...args) => {
    chamadasProgresso.push(args);
    return { quizDailyCorrect: contagens[chamadasProgresso.length - 1] };
  });
  t.mock.method(CarteiraGrupo, 'updateOne', async (...args) => {
    chamadasBonus.push(args);
    return resultadosBonus[chamadasBonus.length - 1];
  });

  const primeiro = await registrarAcertoDiarioQuiz(jogador, grupo);
  const segundo = await registrarAcertoDiarioQuiz(jogador, grupo);

  assert.deepEqual(primeiro, { acertos: 3, meta: 3, bonusConcedido: true });
  assert.deepEqual(segundo, { acertos: 4, meta: 3, bonusConcedido: false });
  assert.equal(chamadasProgresso.length, 2);

  const [filtroProgresso, pipeline, opcoes] = chamadasProgresso[0];
  assert.deepEqual(filtroProgresso, { idWhatsApp: jogador, idGrupo: grupo });
  assert.equal(pipeline[0].$set.quizDailyCorrectDate, hojeStr());
  assert.deepEqual(pipeline[0].$set.quizDailyCorrect.$cond, [
    { $eq: ['$quizDailyCorrectDate', hojeStr()] },
    { $add: [{ $ifNull: ['$quizDailyCorrect', 0] }, 1] },
    1,
  ]);
  assert.equal(opcoes.returnDocument, 'after');

  const [filtroBonus, updateBonus] = chamadasBonus[0];
  assert.equal(filtroBonus.quizDailyCorrectDate, hojeStr());
  assert.deepEqual(filtroBonus.quizDailyCorrect, { $gte: 3 });
  assert.deepEqual(filtroBonus.quizDailyBonusDate, { $ne: hojeStr() });
  assert.equal(updateBonus.$inc.gold, 500);
  assert.equal(updateBonus.$set.quizDailyBonusDate, hojeStr());
  assert.equal(updateBonus.$push.goldHistory.$each[0].amount, 500);
  assert.match(updateBonus.$push.goldHistory.$each[0].item, /bônus diário de participação/i);
});


test('changeGold devolve apenas o saldo numérico da carteira', async t => {
  t.mock.method(LidMapping, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(carteiraService, 'alterarGold', async () => ({ gold: 345 }));
  t.mock.method(carteiraService, 'getCarteira', async () => ({ gold: 345 }));
  t.mock.method(Usuario, 'findOneAndUpdate', async () => ({}));
  t.mock.method(Usuario, 'findOne', () => ({
    lean: async () => ({ dailyMissions: { date: getTodayStr() } }),
  }));

  const saldo = await changeGold(jogador, 15, grupo);

  assert.equal(saldo, 345);
  assert.equal(typeof saldo, 'number');
});

test('duas entregas simultâneas da resposta consomem a rodada uma única vez', async t => {
  t.mock.method(LidMapping, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(LidMapping, 'find', () => ({ select() { return this; }, lean: async () => [] }));
  t.mock.method(carteiraService, 'alterarGold', async () => ({ gold: 15 }));
  t.mock.method(carteiraService, 'getCarteira', async () => ({ gold: 15 }));
  t.mock.method(Usuario, 'findOneAndUpdate', async () => ({}));
  t.mock.method(Usuario, 'findOne', () => ({
    lean: async () => ({ quizPoints: 0, dailyMissions: { date: getTodayStr() } }),
  }));
  t.mock.method(CarteiraGrupo, 'findOneAndUpdate', async () => ({ quizDailyCorrect: 1 }));
  const timeout = setTimeout(() => {}, 30_000);
  quizState.set(jogador, { r: 'Azul', idGrupo: grupo, resolvedJid: jogador, timeout });
  const messages = [];
  const sock = { async sendMessage(_, payload) { messages.push(payload); } };
  const msg = { key: { id: 'quiz-answer-test', remoteJid: grupo, participant: jogador } };
  try {
    await Promise.all([handleQuiz(sock, msg, grupo, 'Teste', jogador, 'Azul'),
      handleQuiz(sock, msg, grupo, 'Teste', jogador, 'Azul')]);
    assert.equal(carteiraService.alterarGold.mock.callCount(), 1);
    assert.equal(messages.length, 1);
  } finally {
    clearTimeout(timeout);
    quizState.delete(jogador);
  }
});
