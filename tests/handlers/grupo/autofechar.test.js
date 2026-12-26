'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const scheduler = require('../../../src/handlers/grupo/autofechar');

const originalFind = GrupoConfig.find;
const originalUpdateOne = GrupoConfig.updateOne;

let grupos;
let atualizacoes;
let acoes;
let mensagens;

GrupoConfig.find = filtro => ({
  select() { return this; },
  lean: async () => grupos.filter(grupo => filtro.autoFecharAtivo === undefined || grupo.autoFecharAtivo === filtro.autoFecharAtivo),
});
GrupoConfig.updateOne = async (filtro, atualizacao) => {
  atualizacoes.push({ filtro, atualizacao });
  const grupo = grupos.find(item => item.idGrupo === filtro.idGrupo);
  if (grupo) Object.assign(grupo, atualizacao.$set || {});
  return { modifiedCount: grupo ? 1 : 0 };
};

function criarSocket() {
  return {
    user: { id: '5511999999999@s.whatsapp.net' },
    async groupSettingUpdate(jid, estado) {
      acoes.push({ jid, estado });
    },
    async sendMessage(jid, payload) {
      mensagens.push({ jid, payload });
    },
  };
}

test.beforeEach(() => {
  scheduler.pararAgendadorAutoFechar();
  grupos = [{
    idGrupo: '120363000000000000@g.us',
    autoFecharAtivo: true,
    horaFechar: '22:00',
    horaAbrir: '08:00',
    autoFecharUltimoFechoDia: null,
    autoFecharUltimaAberturaDia: null,
  }];
  atualizacoes = [];
  acoes = [];
  mensagens = [];
});

test.after(() => {
  scheduler.pararAgendadorAutoFechar();
  GrupoConfig.find = originalFind;
  GrupoConfig.updateOne = originalUpdateOne;
});

test('converte o instante UTC para o fuso de Brasília', () => {
  const local = scheduler.obterDataHoraLocal(new Date('2026-12-12T01:00:00.000Z'));
  assert.deepEqual(local, { dia: '2026-12-11', hora: '22:00' });
});

test('fecha o grupo no horário programado e não repete a acção no mesmo dia', async () => {
  const sock = criarSocket();
  const instanteFecho = new Date('2026-12-12T01:00:00.000Z');

  const resultado = await scheduler.executarCicloAutoFechar(sock, instanteFecho);
  assert.equal(resultado.executados, 1);
  assert.deepEqual(acoes, [{
    jid: grupos[0].idGrupo,
    estado: 'announcement',
  }]);
  assert.equal(grupos[0].autoFecharUltimoFechoDia, '2026-12-11');
  assert.match(mensagens[0].payload.text, /GRUPO FECHADO/u);
  assert.match(mensagens[0].payload.text, /Próxima abertura/u);
  assert.match(mensagens[0].payload.text, /08:00/u);
  assert.match(mensagens[0].payload.text, /Data prevista/u);
  assert.match(mensagens[0].payload.text, /2026-12-12/u);

  await scheduler.executarCicloAutoFechar(sock, instanteFecho);
  assert.equal(acoes.length, 1);
  assert.equal(mensagens.length, 1);
});

test('abre o grupo no horário programado e persiste a execução diária', async () => {
  const sock = criarSocket();
  const instanteAbertura = new Date('2026-12-11T11:00:00.000Z');

  const resultado = await scheduler.executarCicloAutoFechar(sock, instanteAbertura);
  assert.equal(resultado.executados, 1);
  assert.deepEqual(acoes, [{
    jid: grupos[0].idGrupo,
    estado: 'not_announcement',
  }]);
  assert.equal(grupos[0].autoFecharUltimaAberturaDia, '2026-12-11');
  assert.match(mensagens[0].payload.text, /GRUPO ABERTO/u);
  assert.match(mensagens[0].payload.text, /Próximo fecho/u);
  assert.match(mensagens[0].payload.text, /22:00/u);
  assert.match(mensagens[0].payload.text, /Data prevista/u);
  assert.match(mensagens[0].payload.text, /2026-12-11/u);
});

test('calcula a próxima abertura no mesmo dia quando o fecho ocorre antes dela', () => {
  const proxima = scheduler.obterProximaMudancaAutomatica({
    acaoAtual: 'fechar',
    diaAtual: '2026-12-26',
    horaAtual: '01:00',
    horaFechar: '01:00',
    horaAbrir: '08:00',
  });
  assert.deepEqual(proxima, { acao: 'abrir', horario: '08:00', dia: '2026-12-26' });
});

test('calcula a próxima abertura no dia seguinte quando o fecho ocorre depois dela', () => {
  const proxima = scheduler.obterProximaMudancaAutomatica({
    acaoAtual: 'fechar',
    diaAtual: '2026-12-26',
    horaAtual: '22:00',
    horaFechar: '22:00',
    horaAbrir: '08:00',
  });
  assert.deepEqual(proxima, { acao: 'abrir', horario: '08:00', dia: '2026-12-27' });
});

test('calcula o próximo fecho no dia seguinte quando a abertura ocorre depois da meia-noite do fecho', () => {
  const proxima = scheduler.obterProximaMudancaAutomatica({
    acaoAtual: 'abrir',
    diaAtual: '2026-12-26',
    horaAtual: '23:00',
    horaFechar: '01:00',
    horaAbrir: '23:00',
  });
  assert.deepEqual(proxima, { acao: 'fechar', horario: '01:00', dia: '2026-12-27' });
});

test('não executa horários de grupos com a automação desligada', async () => {
  grupos[0].autoFecharAtivo = false;
  const resultado = await scheduler.executarCicloAutoFechar(
    criarSocket(),
    new Date('2026-12-12T01:00:00.000Z'),
  );

  assert.equal(resultado.executados, 0);
  assert.equal(acoes.length, 0);
  assert.equal(mensagens.length, 0);
  assert.equal(atualizacoes.length, 0);
});
