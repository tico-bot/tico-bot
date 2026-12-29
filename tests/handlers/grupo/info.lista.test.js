'use strict';
require('../../helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const stringWidth = require('string-width');
const { handleListaAdm, handleListaMembros, handleAdms } = require('../../../src/handlers/grupo/info');

const GROUP = '120363111111111111@g.us';
const ADMIN = '5511888888888@s.whatsapp.net';
const SECOND_ADMIN = '5511777777777@s.whatsapp.net';
const MEMBER = '5511999999999@s.whatsapp.net';

function criarHarness() {
  global._groupMetadataCache?.delete(GROUP);
  global._admsCooldownMap?.delete(GROUP);
  const eventos = [];
  const metadata = {
    subject: 'Grupo de teste',
    participants: [
      { id: ADMIN, admin: 'superadmin', name: 'Admin principal' },
      { id: SECOND_ADMIN, admin: 'admin', name: 'Admin secundário' },
      { id: MEMBER, admin: null, name: 'Participante' },
    ],
  };
  const sock = {
    async groupMetadata(jid) {
      assert.equal(jid, GROUP);
      return metadata;
    },
    async sendMessage(jid, payload, options) {
      eventos.push({ jid, payload, options });
      return {};
    },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: ADMIN },
    message: {},
  };
  return { sock, msg, eventos };
}

function assertCabecalhoCompacto(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  assert.equal(linhas[0], `┏━ ${titulo} ━┓`);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.doesNotMatch(linhas[0], /𖦹|⭒/u);
}

test('/listaadm responde com cartão compacto quando o destino não é um grupo', async () => {
  const sent = [];
  const jid = '5511888888888@s.whatsapp.net';
  const sock = { async sendMessage(_jid, payload) { sent.push(payload); } };
  const msg = { key: { remoteJid: jid }, message: {} };

  await handleListaAdm(sock, msg, jid, {});

  assert.equal(sent.length, 1);
  assertCabecalhoCompacto(sent[0].text, '⚠️ APENAS EM GRUPOS');
  assert.match(juntarContinuacoesVisuais(sent[0].text), /só funciona dentro de grupos/u);
});

test('/listaadm apresenta os administradores com cabeçalho compacto e menções preservadas', async () => {
  const h = criarHarness();

  await handleListaAdm(h.sock, h.msg, GROUP, {});

  assert.equal(h.eventos.length, 1);
  const payload = h.eventos[0].payload;
  assertCabecalhoCompacto(payload.text, '👑 ADMINS DO GRUPO');
  assert.match(juntarContinuacoesVisuais(payload.text), /Admin principal/u);
  assert.match(juntarContinuacoesVisuais(payload.text), /Admin secundário/u);
  assert.match(juntarContinuacoesVisuais(payload.text), /Total: 2 admin/u);
  assert.deepEqual(payload.mentions, [ADMIN, SECOND_ADMIN]);
});

test('/listamembros apresenta a lista paginada com cabeçalho compacto e menções preservadas', async () => {
  const h = criarHarness();

  await handleListaMembros(h.sock, h.msg, GROUP, {});

  assert.equal(h.eventos.length, 1);
  const payload = h.eventos[0].payload;
  assertCabecalhoCompacto(payload.text, '👥 MEMBROS DO GRUPO');
  assert.match(juntarContinuacoesVisuais(payload.text), /Exibindo 1–1 de 1 membros \(3 participantes no grupo\)/u);
  assert.match(juntarContinuacoesVisuais(payload.text), /Participante/u);
  assert.deepEqual(payload.mentions, [MEMBER]);
});

test('/adms e o alias /chamaradms usam cartão compacto e mantêm a chamada aos administradores', async () => {
  const h = criarHarness();

  await handleAdms(h.sock, h.msg, GROUP, '!chamaradms Preciso de ajuda', {});

  assert.equal(h.eventos.length, 1);
  const payload = h.eventos[0].payload;
  assertCabecalhoCompacto(payload.text, '🚨 CHAMANDO ADMINISTRADORES');
  assert.ok(juntarContinuacoesVisuais(payload.text).includes('📢 *Motivo:* Preciso de ajuda'));
  assert.match(juntarContinuacoesVisuais(payload.text), /Admin principal/u);
  assert.match(juntarContinuacoesVisuais(payload.text), /Admin secundário/u);
  assert.deepEqual(payload.mentions, [ADMIN, SECOND_ADMIN]);
});
