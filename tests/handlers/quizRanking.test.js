'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertOrnamentadoCompacto } = require('../helpers/cabecalho-cartao');
const CarteiraGrupo = require('../../src/models/CarteiraGrupo');
const ExtraState = require('../../src/models/ExtraState');
const groupAccessPolicy = require('../../src/services/tico-group-access-policy');
const {
  enviarAviso,
  executarPremiacao,
  PREMIOS_PRATA,
  PARTICIPATION_TARGET,
  PARTICIPATION_REWARD,
  calcularProximaPremiacao,
  obterHorarioGrupo,
  resolverHorariosGrupos,
  estaDentroDaJanelaPremiacao,
} = require('../../src/handlers/quizRanking');

const groupJid = '120363000000000000@g.us';
const dataPremiacao = '2026-11-13';

const LidMapping = require('../../src/models/LidMapping');
const groupConfig = require('../../src/services/tico-router/group-config-cache');
test.beforeEach(t => t.mock.method(groupConfig, 'getCachedGrupoConfig', async () => ({ botAtivo: true })));
test.beforeEach(t => t.mock.method(LidMapping, 'find', () => ({
  select() { return this; },
  async lean() { return []; },
})));

function rankingQuery(rows) {
  return {
    select() { return this; }, sort() { return this; }, lean() { return this; },
    cursor() {
      let i = 0;
      return { async next() { return rows[i++] || null; }, async close() {} };
    },
  };
}

function applyEventStatus(events, filter, update) {
  const current = events.get(filter._id);
  if (filter['value.status'] && current?.status !== filter['value.status']) return { modifiedCount: 0 };
  if (update.$set?.['value.status']) current.status = update.$set['value.status'];
  return { modifiedCount: 1 };
}

test('aviso diário anuncia os novos prémios e o bônus de participação', async t => {
  t.mock.method(groupAccessPolicy, 'getGroupAccessStatus', async () => 'full');
  const sent = [];
  const sock = { async sendMessage(jid, payload) { sent.push({ jid, payload }); } };
  await enviarAviso(sock, new Set([groupJid]), '60min');

  assert.equal(sent.length, 1);
  const texto = sent[0].payload.text;
  assert.match(texto, /\+10\.000 Prata/);
  assert.match(texto, /\+5\.000 Prata/);
  assert.match(texto, /\+3\.500 Prata/);
  assert.match(texto, /3 perguntas/);
  assert.match(texto, /\+500 Pratas/);
  assert.match(texto, /18h00/);
  assert.doesNotMatch(texto, /R\$|reais?/i);
});

test('avisos do quiz usam o horário específico do grupo', async t => {
  t.mock.method(groupAccessPolicy, 'getGroupAccessStatus', async () => 'full');
  const sent = [];
  const sock = { async sendMessage(jid, payload) { sent.push({ jid, payload }); } };
  const horarioGrupo = obterHorarioGrupo(1);
  const horarios = new Map([[groupJid, horarioGrupo]]);

  await enviarAviso(sock, new Set([groupJid]), '10min', horarios);

  assert.equal(sent.length, 1);
  assert.ok(sent[0].payload.text.includes(horarioGrupo.texto));
  assert.doesNotMatch(sent[0].payload.text, /18h00/);
});

test('premiação diária multiplica os prêmios por dez, registra o pagamento e zera o placar', async t => {
  t.mock.method(groupAccessPolicy, 'getGroupAccessStatus', async () => 'full');
  const top3 = [
    { idWhatsApp: '5511999999991@s.whatsapp.net', quizPoints: 120 },
    { idWhatsApp: '5511999999992@s.whatsapp.net', quizPoints: 90 },
    { idWhatsApp: '5511999999993@s.whatsapp.net', quizPoints: 60 },
  ];
  const eventos = new Map();
  const pagamentos = [];
  const resets = [];
  const mensagens = [];

  t.mock.method(ExtraState, 'findById', (id) => ({
    async lean() { return eventos.has(id) ? { value: eventos.get(id) } : null; },
  }));
  t.mock.method(ExtraState, 'updateOne', async (filtro, update) => {
    const atual = eventos.get(filtro._id);
    if (update.$setOnInsert && !atual) eventos.set(filtro._id, update.$setOnInsert.value);
    if (update.$set?.value) eventos.set(filtro._id, update.$set.value);
    return applyEventStatus(eventos, filtro, update);
  });
  t.mock.method(CarteiraGrupo, 'find', () => rankingQuery(top3));
  t.mock.method(CarteiraGrupo, 'updateOne', async (...args) => {
    pagamentos.push(args);
    return { modifiedCount: 1 };
  });
  t.mock.method(CarteiraGrupo, 'updateMany', async (...args) => {
    resets.push(args);
    return { modifiedCount: 0 };
  });

  const sock = {
    getName(jid) { return `Jogador ${jid.slice(-1)}`; },
    async sendMessage(jid, payload) { mensagens.push({ jid, payload }); },
  };

  await executarPremiacao(sock, new Set([groupJid]), dataPremiacao);

  assert.deepEqual(PREMIOS_PRATA, [10000, 5000, 3500]);
  assert.equal(PARTICIPATION_TARGET, 3);
  assert.equal(PARTICIPATION_REWARD, 500);
  assert.equal(pagamentos.length, 3);
  for (let i = 0; i < pagamentos.length; i++) {
    const [filtro, update] = pagamentos[i];
    assert.deepEqual(filtro.$or, [{ quizPrizeDate: null }, { quizPrizeDate: { $lt: dataPremiacao } }]);
    assert.equal(update.$inc.gold, PREMIOS_PRATA[i]);
    assert.equal(update.$set.quizPrizeDate, dataPremiacao);
    assert.equal(update.$set.quizPoints, 0);
    assert.equal(update.$push.goldHistory.$each[0].type, 'recebido');
    assert.equal(update.$push.goldHistory.$each[0].amount, PREMIOS_PRATA[i]);
    assert.match(update.$push.goldHistory.$each[0].item, /Premiação diária de quiz/);
  }

  assert.equal(resets.length, 1);
  assert.deepEqual(resets[0][0], { idGrupo: groupJid, quizPoints: { $gt: 0 },
    $or: [{ quizResetDate: null }, { quizResetDate: { $lt: dataPremiacao } }] });
  assert.deepEqual(resets[0][1], { $set: { quizPoints: 0, quizResetDate: dataPremiacao } });
  assert.equal(mensagens.length, 1);
  assertOrnamentadoCompacto(mensagens[0].payload.text, '🏆 PREMIAÇÃO DIÁRIA DE QUIZ!');
  assert.match(mensagens[0].payload.text, /\+10\.000 Prata/);
  assert.match(mensagens[0].payload.text, /\+5\.000 Prata/);
  assert.match(mensagens[0].payload.text, /\+3\.500 Prata/);
  assert.match(mensagens[0].payload.text, /Amanhã/);
  assert.equal([...eventos.values()][0].status, 'completed');

  // Rodar novamente a mesma data não deve pagar nem anunciar outra vez.
  await executarPremiacao(sock, new Set([groupJid]), dataPremiacao);
  assert.equal(pagamentos.length, 3);
  assert.equal(mensagens.length, 1);
});


test('avisos de premiacao sao enviados apenas a grupos com acesso completo', async t => {
  const paidGroup = '120363000000000101@g.us';
  const freeGroup = '120363000000000102@g.us';
  const unavailableGroup = '120363000000000103@g.us';
  const statuses = new Map([
    [paidGroup, 'full'],
    [freeGroup, 'limited'],
    [unavailableGroup, 'unavailable'],
  ]);
  t.mock.method(groupAccessPolicy, 'getGroupAccessStatus', async groupId => statuses.get(groupId));

  const sent = [];
  const sock = { async sendMessage(jid, payload) { sent.push({ jid, payload }); } };
  for (const type of ['60min', '10min', '5min']) {
    sent.length = 0;
    await enviarAviso(sock, new Set([paidGroup, freeGroup, unavailableGroup]), type);
    assert.deepEqual(sent.map(item => item.jid), [paidGroup], 'notice type: ' + type);
    assert.ok(sent[0].payload.text.length > 0);
  }
});

test('grupo gratis recebe creditos, mas nao recebe o anuncio diario', async t => {
  const top3 = [
    { idWhatsApp: '5511999999901@s.whatsapp.net', quizPoints: 120 },
    { idWhatsApp: '5511999999902@s.whatsapp.net', quizPoints: 90 },
    { idWhatsApp: '5511999999903@s.whatsapp.net', quizPoints: 60 },
  ];
  const events = new Map();
  const payments = [];
  const messages = [];
  t.mock.method(groupAccessPolicy, 'getGroupAccessStatus', async () => 'limited');
  t.mock.method(ExtraState, 'findById', id => ({
    async lean() { return events.has(id) ? { value: events.get(id) } : null; },
  }));
  t.mock.method(ExtraState, 'updateOne', async (filter, update) => {
    const current = events.get(filter._id);
    if (update.$setOnInsert && !current) events.set(filter._id, update.$setOnInsert.value);
    if (update.$set?.value) events.set(filter._id, update.$set.value);
    return applyEventStatus(events, filter, update);
  });
  t.mock.method(CarteiraGrupo, 'find', () => rankingQuery(top3));
  t.mock.method(CarteiraGrupo, 'updateOne', async (...args) => {
    payments.push(args);
    return { modifiedCount: 1 };
  });
  t.mock.method(CarteiraGrupo, 'updateMany', async () => ({ modifiedCount: 1 }));

  const sock = { async sendMessage(jid, payload) { messages.push({ jid, payload }); } };
  await executarPremiacao(sock, new Set([groupJid]), dataPremiacao);

  assert.equal(payments.length, 3, 'all three prizes must still be credited');
  assert.equal(messages.length, 0, 'the free group must not receive the prize announcement');
  const event = [...events.values()][0];
  assert.equal(event.status, 'completed', 'the event must finish without a pending announcement');
});

test('os horários dos grupos são distintos e ficam entre 13h e 23h', () => {
  const horarios = Array.from({ length: 25 }, (_, indice) => obterHorarioGrupo(indice));
  const minutos = horarios.map(horario => horario.hora * 60 + horario.minuto);

  assert.equal(horarios[0].texto, '18h00');
  assert.equal(new Set(minutos).size, horarios.length);
  for (const minuto of minutos) {
    assert.ok(minuto >= 13 * 60 && minuto <= 23 * 60);
  }

  // Antes do horário reservado, a premiação acontece no mesmo dia.
  const antes = calcularProximaPremiacao(new Date('2026-11-13T20:00:00.000Z'), 0);
  assert.equal(antes.horario.texto, '18h00');
  assert.equal(antes.data, '2026-11-13');
  assert.equal(antes.instante.toISOString(), '2026-11-13T21:00:00.000Z');

  // Depois das 23h, a próxima execução fica no mesmo horário reservado do dia seguinte.
  const depois = calcularProximaPremiacao(new Date('2026-11-14T02:00:00.000Z'), 0);
  assert.equal(depois.horario.texto, '18h00');
  assert.equal(depois.data, '2026-11-14');
  assert.equal(depois.instante.toISOString(), '2026-11-14T21:00:00.000Z');
});

test('a recuperação de premiações atrasadas nunca executa fora da janela de 13h a 23h', () => {
  assert.equal(estaDentroDaJanelaPremiacao({ hora: 12, minuto: 59 }), false);
  assert.equal(estaDentroDaJanelaPremiacao({ hora: 13, minuto: 0 }), true);
  assert.equal(estaDentroDaJanelaPremiacao({ hora: 18, minuto: 30 }), true);
  assert.equal(estaDentroDaJanelaPremiacao({ hora: 23, minuto: 0 }), true);
  assert.equal(estaDentroDaJanelaPremiacao({ hora: 23, minuto: 1 }), false);
  assert.equal(estaDentroDaJanelaPremiacao(null), false);
});

test('horários antigos são migrados e novos grupos recebem reservas estáveis e distintas', async t => {
  const grupoA = '120363000000000001@g.us';
  const grupoB = '120363000000000002@g.us';
  const grupoC = '120363000000000003@g.us';
  const estado = new Map([['quiz_premiacao_horarios_grupos', {
    versao: 1,
    proximoIndice: 2,
    atribuicoes: [
      { grupo: grupoA, indice: 0 },
      { grupo: grupoB, indice: 1 },
    ],
  }]]);
  t.mock.method(ExtraState, 'findById', id => ({
    async lean() {
      return estado.has(id) ? { value: estado.get(id) } : null;
    },
  }));
  t.mock.method(ExtraState, 'updateOne', async (filtro, update) => {
    if (update.$set?.value) estado.set(filtro._id, update.$set.value);
    return { modifiedCount: 1 };
  });

  const primeira = await resolverHorariosGrupos(new Set([grupoB, grupoA]));
  assert.equal(primeira.atribuicoes.get(grupoA), 0);
  assert.equal(primeira.atribuicoes.get(grupoB), 1);
  const horarioA = primeira.horarios.get(grupoA).texto;
  const horarioB = primeira.horarios.get(grupoB).texto;
  assert.notEqual(horarioA, horarioB);
  const estadoMigrado = estado.get('quiz_premiacao_horarios_grupos');
  assert.equal(estadoMigrado.versao, 2);
  assert.ok(estadoMigrado.atribuicoes.every(item => Number.isInteger(item.minutoDoDia)));

  const segunda = await resolverHorariosGrupos(new Set([grupoC, grupoB, grupoA]));
  assert.equal(segunda.atribuicoes.get(grupoA), 0);
  assert.equal(segunda.atribuicoes.get(grupoB), 1);
  assert.equal(segunda.atribuicoes.get(grupoC), 2);
  assert.equal(segunda.horarios.get(grupoA).texto, horarioA);
  assert.equal(segunda.horarios.get(grupoB).texto, horarioB);
  assert.notEqual(segunda.horarios.get(grupoC).texto, horarioA);
  assert.notEqual(segunda.horarios.get(grupoC).texto, horarioB);

  for (const horario of segunda.horarios.values()) {
    const minuto = horario.hora * 60 + horario.minuto;
    assert.ok(minuto >= 13 * 60 && minuto <= 23 * 60);
  }
});

test('a apuração de um grupo não bloqueia a de outro, mesmo com estado global antigo concluído', async t => {
  const eventos = new Map([
    ['quiz_premiacao_diaria_global:' + dataPremiacao, { status: 'completed' }],
  ]);
  t.mock.method(ExtraState, 'findById', id => ({
    async lean() {
      return eventos.has(id) ? { value: eventos.get(id) } : null;
    },
  }));
  t.mock.method(ExtraState, 'updateOne', async (filtro, update) => {
    if (update.$setOnInsert?.value && !eventos.has(filtro._id)) {
      eventos.set(filtro._id, update.$setOnInsert.value);
    }
    if (update.$set?.value) eventos.set(filtro._id, update.$set.value);
    return applyEventStatus(eventos, filtro, update);
  });
  t.mock.method(CarteiraGrupo, 'find', () => rankingQuery([]));

  const grupoA = '120363000000000011@g.us';
  const grupoB = '120363000000000012@g.us';
  const sock = { async sendMessage() { throw new Error('não deveria enviar prémio sem vencedores'); } };

  await executarPremiacao(sock, new Set([grupoA]), dataPremiacao);
  await executarPremiacao(sock, new Set([grupoB]), dataPremiacao);

  const idA = 'quiz_premiacao_diaria:' + dataPremiacao + ':' + encodeURIComponent(grupoA);
  const idB = 'quiz_premiacao_diaria:' + dataPremiacao + ':' + encodeURIComponent(grupoB);
  assert.equal(eventos.get(idA).status, 'completed');
  assert.equal(eventos.get(idB).status, 'completed');
});

test('próxima premiação respeita o horário reservado entre 13h e 23h de Brasília', () => {
  // 17h00 em Brasília (20h UTC): ainda será hoje às 18h00 (21h UTC).
  const antes = calcularProximaPremiacao(new Date('2026-11-13T20:00:00.000Z'));
  assert.equal(antes.data, '2026-11-13');
  assert.equal(antes.horario.texto, '18h00');
  assert.equal(antes.instante.toISOString(), '2026-11-13T21:00:00.000Z');

  // 20h00 em Brasília: a próxima execução será amanhã às 18h00.
  const depois = calcularProximaPremiacao(new Date('2026-11-13T23:00:00.000Z'));
  assert.equal(depois.data, '2026-11-14');
  assert.equal(depois.horario.texto, '18h00');
  assert.equal(depois.instante.toISOString(), '2026-11-14T21:00:00.000Z');
});

test('ranking preserva ordem e só classifica uma carteira por vínculo PN/LID confirmado', async t => {
  const { consultarRankingQuiz } = require('../../src/handlers/quizRanking');
  const lid = '10101010101010@lid';
  const pn = '5511000000000@s.whatsapp.net';
  const other = '5511000000001@s.whatsapp.net';
  t.mock.method(LidMapping, 'find', () => ({
    select() { return this; },
    async lean() { return [{ lid, pn, source: 'group_metadata' }]; },
  }));
  t.mock.method(CarteiraGrupo, 'find', () => rankingQuery([
    { idWhatsApp: lid, quizPoints: 50 },
    { idWhatsApp: pn, quizPoints: 40 },
    { idWhatsApp: other, quizPoints: 30 },
  ]));
  assert.deepEqual((await consultarRankingQuiz(groupJid, 2)).map(row => row.idWhatsApp), [lid, other]);
});

test('grupo com bot desativado não consulta vencedores nem envia avisos', async t => {
  t.mock.method(groupConfig, 'getCachedGrupoConfig', async () => ({ botAtivo: false }));
  t.mock.method(ExtraState, 'findById', () => assert.fail('premiação indevida'));
  const sock = { sendMessage() { assert.fail('aviso indevido'); } };
  await executarPremiacao(sock, [groupJid], dataPremiacao);
  await enviarAviso(sock, [groupJid], '60min');
});

test('execuções concorrentes de um evento pago anunciam um único resultado', async t => {
  const winner = { idWhatsApp: '5511000000000@s.whatsapp.net', pontos: 20, colocacao: 1, premio: 10000 };
  const event = { status: 'paid', vencedores: [winner] };
  let sends = 0;
  t.mock.method(groupAccessPolicy, 'getGroupAccessStatus', async () => 'full');
  t.mock.method(ExtraState, 'findById', () => ({ async lean() { return { value: { ...event } }; } }));
  t.mock.method(ExtraState, 'updateOne', async (filter, update) => {
    if (event.status !== filter['value.status']) return { modifiedCount: 0 };
    event.status = update.$set['value.status'];
    return { modifiedCount: 1 };
  });
  const sock = { async sendMessage() { sends++; } };
  await Promise.all([executarPremiacao(sock, [groupJid], dataPremiacao),
    executarPremiacao(sock, [groupJid], dataPremiacao)]);
  assert.equal(sends, 1);
  assert.equal(event.status, 'completed');
});
