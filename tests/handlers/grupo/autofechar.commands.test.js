'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const helpers = require('../../../src/handlers/grupo/helpers');

const originalCheckAdmin = helpers.checkAdmin;
const originalFindOne = GrupoConfig.findOne;
const originalFindOneAndUpdate = GrupoConfig.findOneAndUpdate;

let configAtual;
let escrita;
let chamadasGrupo;
let mensagens;

helpers.checkAdmin = async () => true;
const {
  handleFecharAbrir,
  handleAutoFecharToggle,
  handleHorariosAutoFechar,
  handleLimparHorariosAutoFechar,
} = require('../../../src/handlers/grupo/configuracao');

GrupoConfig.findOne = () => ({ lean: async () => configAtual ? { ...configAtual } : null });
GrupoConfig.findOneAndUpdate = async (_filtro, atualizacao) => {
  escrita = atualizacao;
  configAtual = { ...(configAtual || {}) };
  Object.assign(configAtual, atualizacao.$set || {});
  for (const campo of Object.keys(atualizacao.$unset || {})) delete configAtual[campo];
  return configAtual;
};

const jid = '120363000000000000@g.us';
const msg = { key: { remoteJid: jid, participant: '5511999999999@s.whatsapp.net' } };

function criarSocket() {
  return {
    async groupSettingUpdate(grupo, estado) {
      chamadasGrupo.push({ grupo, estado });
    },
    async sendMessage(_grupo, payload) {
      mensagens.push(payload);
    },
  };
}

test.beforeEach(() => {
  configAtual = {
    horaFechar: '22:00',
    horaAbrir: '08:00',
    autoFecharAtivo: false,
  };
  escrita = null;
  chamadasGrupo = [];
  mensagens = [];
});

test.after(() => {
  helpers.checkAdmin = originalCheckAdmin;
  GrupoConfig.findOne = originalFindOne;
  GrupoConfig.findOneAndUpdate = originalFindOneAndUpdate;
});

test('/autofechar on activa a automação apenas com os dois horários configurados', async () => {
  await handleAutoFecharToggle(criarSocket(), msg, jid, 'on');

  assert.equal(escrita.$set.autoFecharAtivo, true);
  assert.equal(configAtual.horaFechar, '22:00');
  assert.equal(configAtual.horaAbrir, '08:00');
  assert.match(mensagens[0].text, /AUTOFECHAR ACTIVADO/u);
  assert.match(mensagens[0].text, /22:00/u);
  assert.match(mensagens[0].text, /08:00/u);
  assert.ok(mensagens[0].text.startsWith('┏'));
});

test('/autofechar off desactiva sem apagar os horários', async () => {
  configAtual.autoFecharAtivo = true;
  await handleAutoFecharToggle(criarSocket(), msg, jid, 'off');

  assert.equal(escrita.$set.autoFecharAtivo, false);
  assert.equal(configAtual.horaFechar, '22:00');
  assert.equal(configAtual.horaAbrir, '08:00');
  assert.match(mensagens[0].text, /AUTOFECHAR DESACTIVADO/u);
});

test('/autofechar on exige que os horários de abertura e fecho estejam definidos', async () => {
  configAtual.horaAbrir = null;
  await handleAutoFecharToggle(criarSocket(), msg, jid, 'on');

  assert.equal(escrita, null);
  assert.match(mensagens[0].text, /CONFIGURE OS HORÁRIOS/u);
});

test('/fechar HH:MM programa o fecho sem fechar o grupo imediatamente', async () => {
  await handleFecharAbrir(criarSocket(), msg, jid, true, '21:45');

  assert.equal(escrita.$set.horaFechar, '21:45');
  assert.equal(chamadasGrupo.length, 0);
  assert.match(mensagens[0].text, /HORÁRIO DE FECHO/u);
  assert.match(mensagens[0].text, /21:45/u);
});

test('/abrir HH:MM programa a abertura e rejeita um horário igual ao fecho', async () => {
  await handleFecharAbrir(criarSocket(), msg, jid, false, '22:00');

  assert.equal(escrita, null);
  assert.match(mensagens[0].text, /HORÁRIOS IGUAIS/u);
  assert.equal(chamadasGrupo.length, 0);
});

test('horário inválido é rejeitado', async () => {
  await handleFecharAbrir(criarSocket(), msg, jid, true, '24:00');

  assert.equal(escrita, null);
  assert.match(mensagens[0].text, /HORÁRIO INVÁLIDO/u);
});

test('/fechar sem horário mantém a execução manual imediata', async () => {
  await handleFecharAbrir(criarSocket(), msg, jid, true);

  assert.deepEqual(chamadasGrupo, [{ grupo: jid, estado: 'announcement' }]);
  assert.match(mensagens[0].text, /GRUPO FECHADO/u);
  assert.doesNotMatch(mensagens[0].text, /Próxima abertura/u);
  assert.equal(escrita, null);
});

test('/fechar imediato informa a próxima abertura quando a automação está activa', async () => {
  configAtual.autoFecharAtivo = true;
  await handleFecharAbrir(criarSocket(), msg, jid, true);

  assert.match(mensagens[0].text, /GRUPO FECHADO/u);
  assert.match(mensagens[0].text, /Próxima abertura/u);
  assert.match(mensagens[0].text, /08:00/u);
  assert.match(mensagens[0].text, /Data prevista/u);
});

test('/abrir imediato informa o próximo fecho quando a automação está activa', async () => {
  configAtual.autoFecharAtivo = true;
  await handleFecharAbrir(criarSocket(), msg, jid, false);

  assert.match(mensagens[0].text, /GRUPO ABERTO/u);
  assert.match(mensagens[0].text, /Próximo fecho/u);
  assert.match(mensagens[0].text, /22:00/u);
  assert.match(mensagens[0].text, /Data prevista/u);
});

test('/limparhorarios apaga a programação e desactiva o sistema', async () => {
  configAtual.autoFecharAtivo = true;
  await handleLimparHorariosAutoFechar(criarSocket(), msg, jid);

  assert.equal(escrita.$set.autoFecharAtivo, false);
  assert.ok(escrita.$unset.horaFechar);
  assert.ok(escrita.$unset.horaAbrir);
  assert.equal(configAtual.horaFechar, undefined);
  assert.equal(configAtual.horaAbrir, undefined);
  assert.match(mensagens[0].text, /HORÁRIOS REMOVIDOS/u);
});

test('/horarios mostra o estado e os horários guardados', async () => {
  configAtual.autoFecharAtivo = true;
  await handleHorariosAutoFechar(criarSocket(), msg, jid);

  assert.match(mensagens[0].text, /HORÁRIOS DO GRUPO/u);
  assert.match(mensagens[0].text, /22:00/u);
  assert.match(mensagens[0].text, /08:00/u);
  assert.match(mensagens[0].text, /ACTIVADO/u);
});
