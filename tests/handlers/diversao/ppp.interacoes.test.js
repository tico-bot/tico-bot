'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PPPPerfil, PPPMatch } = require('../../../src/handlers/diversao/ppp.shared');
const { handleVerContato } = require('../../../src/handlers/diversao/ppp.interacoes');

function substituir(t, objeto, chave, valor) {
  const original = objeto[chave];
  objeto[chave] = valor;
  t.after(() => { objeto[chave] = original; });
}

const grupoA = '120363000000000000@g.us';
const grupoB = '120363000000000001@g.us';
const meu = {
  grupoId: grupoA, userJid: '5511999999999@s.whatsapp.net', identificadores: ['5511999999999@s.whatsapp.net'],
  codigo: 'AAAAAAAA', nome: 'Alex', faixaEtaria: '18+', permitirContato: true, bloqueados: [],
};
const alvo = {
  grupoId: grupoA, userJid: '5511888888888@s.whatsapp.net', identificadores: ['5511888888888@s.whatsapp.net'],
  codigo: 'BBBBBBBB', nome: 'Sam', faixaEtaria: '18+', permitirContato: true, bloqueados: [],
};
const match = { grupoId: grupoA, ativo: true, participanteA: meu.userJid, participanteB: alvo.userJid, codigoA: meu.codigo, codigoB: alvo.codigo };

function criarSocket() {
  const enviados = [];
  return {
    enviados,
    gruposConsultados: [],
    sock: {
      sendMessage: async (jid, payload) => enviados.push({ jid, payload }),
      groupMetadata: async grupoId => {
        const c = this;
        c.gruposConsultados.push(grupoId);
        const participantes = grupoId === grupoA
          ? [{ id: meu.userJid }]
          : [{ id: alvo.userJid }];
        return { participants: participantes };
      },
    },
  };
}

function configurar(t, destino = alvo, origem = meu, resultadoMatch = match) {
  substituir(t, PPPPerfil, 'find', () => ({ lean: async () => [origem] }));
  substituir(t, PPPPerfil, 'findOne', () => ({ lean: async () => destino }));
  substituir(t, PPPMatch, 'findOne', () => ({ lean: async () => resultadoMatch }));
}

test('vercontato só entrega número após Match activo e autorização mútua', async t => {
  const sameGroupTarget = { ...alvo, grupoId: grupoA };
  configurar(t, sameGroupTarget, meu, match);
  const enviados = [];
  const sock = {
    sendMessage: async (jid, payload) => enviados.push({ jid, payload }),
    groupMetadata: async () => ({ participants: [{ id: meu.userJid }, { id: alvo.userJid }] }),
  };
  await handleVerContato(sock, { key: { remoteJid: meu.userJid } }, meu.userJid, meu.userJid, [meu.userJid], 'BBBBBBBB');
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, meu.userJid);
  assert.match(enviados[0].payload.text, /\+5511888888888/);
});

test('vercontato permite Match entre grupos diferentes e confirma os dois grupos de origem', async t => {
  const alvoGrupoB = { ...alvo, grupoId: grupoB };
  const matchEntreGrupos = { ...match, grupoId: grupoB };
  configurar(t, alvoGrupoB, meu, matchEntreGrupos);
  const enviados = [];
  const gruposConsultados = [];
  const sock = {
    sendMessage: async (jid, payload) => enviados.push({ jid, payload }),
    groupMetadata: async grupoId => {
      gruposConsultados.push(grupoId);
      return { participants: [{ id: grupoId === grupoA ? meu.userJid : alvo.userJid }] };
    },
  };
  await handleVerContato(sock, { key: { remoteJid: meu.userJid } }, meu.userJid, meu.userJid, [meu.userJid], 'BBBBBBBB');
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].payload.text, /\+5511888888888/);
  assert.deepEqual(gruposConsultados.sort(), [grupoA, grupoB].sort());
});

test('vercontato não entrega número quando o outro perfil não autorizou', async t => {
  configurar(t, { ...alvo, permitirContato: false }, meu, match);
  const enviados = [];
  const sock = { sendMessage: async (jid, payload) => enviados.push({ jid, payload }), groupMetadata: async () => ({ participants: [{ id: meu.userJid }, { id: alvo.userJid }] }) };
  await handleVerContato(sock, { key: { remoteJid: meu.userJid } }, meu.userJid, meu.userJid, [meu.userJid], 'BBBBBBBB');
  assert.match(enviados[0].payload.text, /autorização mútua/i);
  assert.doesNotMatch(enviados[0].payload.text, /5511888888888/);
});

test('vercontato permite partilha entre dois perfis 13-17 com Match e consentimento mútuo', async t => {
  const menorMeu = { ...meu, faixaEtaria: '13-17', permitirContato: true };
  const menorAlvo = { ...alvo, faixaEtaria: '13-17', permitirContato: true };
  configurar(t, menorAlvo, menorMeu, match);
  const enviados = [];
  const sock = { sendMessage: async (jid, payload) => enviados.push({ jid, payload }), groupMetadata: async () => ({ participants: [{ id: menorMeu.userJid }, { id: menorAlvo.userJid }] }) };
  await handleVerContato(sock, { key: { remoteJid: menorMeu.userJid } }, menorMeu.userJid, menorMeu.userJid, [menorMeu.userJid], 'BBBBBBBB');
  assert.match(enviados[0].payload.text, /\+5511888888888/);
  assert.match(enviados[0].payload.text, /permitida pelos dois perfis/i);
});

test('vercontato exige código de perfil válido e um Match activo', async t => {
  configurar(t, alvo, meu, null);
  const enviados = [];
  const sock = { sendMessage: async (jid, payload) => enviados.push({ jid, payload }), groupMetadata: async () => ({ participants: [{ id: meu.userJid }, { id: alvo.userJid }] }) };
  await handleVerContato(sock, { key: { remoteJid: meu.userJid } }, meu.userJid, meu.userJid, [meu.userJid], 'BBBBBBBB');
  assert.match(enviados[0].payload.text, /autorização mútua/i);
  const d = [];
  await handleVerContato({ sendMessage: async (jid, payload) => d.push(payload.text) }, { key: { remoteJid: meu.userJid } }, meu.userJid, meu.userJid, [meu.userJid], 'not-an-id');
  assert.match(d[0], /código do perfil/i);
});

test('vercontato falha de forma segura quando um participante já saiu do grupo de origem', async t => {
  configurar(t, { ...alvo, grupoId: grupoB }, meu, { ...match, grupoId: grupoB });
  const enviados = [];
  const sock = {
    sendMessage: async (jid, payload) => enviados.push({ jid, payload }),
    groupMetadata: async grupoId => ({ participants: [{ id: grupoId === grupoA ? meu.userJid : 'outra-pessoa@s.whatsapp.net' }] }),
  };
  await handleVerContato(sock, { key: { remoteJid: meu.userJid } }, meu.userJid, meu.userJid, [meu.userJid], 'BBBBBBBB');
  assert.match(enviados[0].payload.text, /já não está no grupo de origem/i);
  assert.doesNotMatch(enviados[0].payload.text, /5511888888888/);
});