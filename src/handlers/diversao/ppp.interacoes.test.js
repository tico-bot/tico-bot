'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PPPPerfil, PPPMatch } = require('./ppp.shared');
const { handleVerContato } = require('./ppp.interacoes');

function substituir(t, objeto, chave, valor) {
  const original = objeto[chave];
  objeto[chave] = valor;
  t.after(() => { objeto[chave] = original; });
}

const grupo = '120363000000000000@g.us';
const meu = {
  grupoId: grupo, userJid: '5511999999999@s.whatsapp.net', identificadores: ['5511999999999@s.whatsapp.net'],
  codigo: 'AAAAAAAA', nome: 'Alex', faixaEtaria: '18+', permitirContato: true, bloqueados: [],
};
const alvo = {
  grupoId: grupo, userJid: '5511888888888@s.whatsapp.net', identificadores: ['5511888888888@s.whatsapp.net'],
  codigo: 'BBBBBBBB', nome: 'Sam', faixaEtaria: '18+', permitirContato: true, bloqueados: [],
};
const match = { grupoId: grupo, ativo: true, participanteA: meu.userJid, participanteB: alvo.userJid, codigoA: meu.codigo, codigoB: alvo.codigo };

function criarSocket() {
  const enviados=[];
  return { enviados, sock: {
    sendMessage: async (jid,payload) => enviados.push({jid,payload}),
    groupMetadata: async () => ({ participants: [{id:meu.userJid},{id:alvo.userJid}] }),
  } };
}

function configurar(t, destino=alvo, origem=meu, resultadoMatch=match) {
  substituir(t, PPPPerfil, 'find', () => ({ lean: async () => [origem] }));
  substituir(t, PPPPerfil, 'findOne', () => ({ lean: async () => destino }));
  substituir(t, PPPMatch, 'findOne', () => ({ lean: async () => resultadoMatch }));
}

test('vercontato só entrega número após Match adulto e autorização mútua', async t => {
  configurar(t);
  const c=criarSocket();
  await handleVerContato(c.sock,{key:{remoteJid:meu.userJid}},meu.userJid,meu.userJid,[meu.userJid],'BBBBBBBB');
  assert.equal(c.enviados.length,1);
  assert.equal(c.enviados[0].jid,meu.userJid);
  assert.match(c.enviados[0].payload.text,/\+5511888888888/);
});

test('vercontato não entrega número quando o outro perfil não autorizou', async t => {
  configurar(t,{...alvo,permitirContato:false});
  const c=criarSocket();
  await handleVerContato(c.sock,{key:{remoteJid:meu.userJid}},meu.userJid,meu.userJid,[meu.userJid],'BBBBBBBB');
  assert.match(c.enviados[0].payload.text,/autorização mútua/i);
  assert.doesNotMatch(c.enviados[0].payload.text,/5511888888888/);
});

test('vercontato nunca partilha contacto de perfil menor de 18 anos', async t => {
  configurar(t,{...alvo,faixaEtaria:'13-17'});
  const c=criarSocket();
  await handleVerContato(c.sock,{key:{remoteJid:meu.userJid}},meu.userJid,meu.userJid,[meu.userJid],'BBBBBBBB');
  assert.match(c.enviados[0].payload.text,/autorização mútua/i);
  assert.doesNotMatch(c.enviados[0].payload.text,/5511888888888/);
});

test('vercontato exige código de perfil válido e um Match activo', async t => {
  configurar(t,alvo,meu,null);
  const c=criarSocket();
  await handleVerContato(c.sock,{key:{remoteJid:meu.userJid}},meu.userJid,meu.userJid,[meu.userJid],'BBBBBBBB');
  assert.match(c.enviados[0].payload.text,/autorização mútua/i);
  const d=criarSocket();
  await handleVerContato(d.sock,{key:{remoteJid:meu.userJid}},meu.userJid,meu.userJid,[meu.userJid],'not-an-id');
  assert.match(d.enviados[0].payload.text,/código do perfil/i);
});

test('vercontato falha de forma segura quando um participante já saiu do grupo', async t => {
  configurar(t);
  const c=criarSocket();
  c.sock.groupMetadata=async()=>({participants:[{id:meu.userJid}]});
  await handleVerContato(c.sock,{key:{remoteJid:meu.userJid}},meu.userJid,meu.userJid,[meu.userJid],'BBBBBBBB');
  assert.match(c.enviados[0].payload.text,/já não está no grupo/i);
  assert.doesNotMatch(c.enviados[0].payload.text,/5511888888888/);
});