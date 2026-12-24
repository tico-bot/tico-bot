'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const shared = require('../../../src/handlers/diversao/ppp.shared');
const PPPPerfil = shared.PPPPerfil;
const PPPAcao = shared.PPPAcao;
const PPPMatch = shared.PPPMatch;
const Notification = require('../../../src/models/Notification');
const mongoose = require('mongoose');
const identidade = require('../../../src/utils/identity');
const { handleCommand, handlePendingMessage } = require('../../../src/handlers/diversao/ppp');

function substituir(t, objeto, chave, valor) {
  const original = objeto[chave];
  objeto[chave] = valor;
  t.after(() => { objeto[chave] = original; });
}

function criarPerfil(userJid, nome, codigo, grupoId='120363000000000000@g.us') {
  return {
    grupoId, userJid, identificadores: [userJid], codigo, nome,
    idade: 24, faixaEtaria: '18+', fotoTipo: 'none', bio: '',
    bloqueados: [], ativo: true,
  };
}

function criarSocket(grupos = {}) {
  const enviados = [];
  return {
    enviados,
    sock: {
      sendMessage: async (jid, payload) => enviados.push({ jid, payload }),
      groupMetadata: async grupoId => {
        if (Object.prototype.hasOwnProperty.call(grupos, grupoId)) return { participants: grupos[grupoId] };
        return { participants: [
          { id: '5511999999999@s.whatsapp.net' },
          { id: '5511888888888@s.whatsapp.net' },
        ] };
      },
    },
  };
}

test('!regppp em grupo encaminha o utilizador ao privado por privacidade', async t => {
  const enviados = [];
  const originalCreate = PPPPerfil.create;
  let tentativasDeCadastro = 0;
  PPPPerfil.create = async () => {
    tentativasDeCadastro++;
    throw new Error('O cadastro não deve ser criado no grupo.');
  };
  t.after(() => { PPPPerfil.create = originalCreate; });

  const sock = { sendMessage: async (jid, payload) => enviados.push({ jid, payload }) };
  const jid = '120363000000000000@g.us';
  const msg = { key: { remoteJid: jid, participant: '5511999999999@s.whatsapp.net' } };
  await handleCommand(sock, msg, jid, '5511999999999@s.whatsapp.net', ['5511999999999@s.whatsapp.net'], 'Alex', '!regppp', () => '!');

  assert.equal(tentativasDeCadastro, 0);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].payload.text, /privado do Tico/i);
  assert.match(enviados[0].payload.text, /!regppp/);
});

test('!regppp cria um perfil universal pelo WhatsApp e mantém os campos do cadastro do site', async t => {
  const pppApi = require('../../../src/routes/api.ppp');
  const pppApiShared = require('../../../src/routes/ppp-api.shared');
  substituir(t, pppApiShared, 'exigirIdentidadeNaRede', async () => true);
  substituir(t, pppApi, 'assertProfileSlotAvailable', async () => true);
  substituir(t, pppApi, 'exigirFotoWhatsApp', async () => true);

  let criado;
  substituir(t, PPPPerfil, 'create', async dados => {
    criado = dados;
    return { ...dados };
  });

  const enviados = [];
  const jid = '5511999999999@s.whatsapp.net';
  const user = jid;
  const sock = { sendMessage: async (destino, payload) => enviados.push({ destino, payload }) };
  const msg = { key: { remoteJid: jid } };
  await handleCommand(sock, msg, jid, user, [user], 'Alex', '!regppp', () => '!');
  for (const resposta of [
    'Alex', '24', 'Gosto de música.', 'feminino', 'mulher',
    'todos', 'pular', 'bissexual', '1', 'SIM',
  ]) {
    await handlePendingMessage(sock, msg, jid, user, [user], resposta);
  }

  assert.ok(criado, 'o perfil deve ser criado após a confirmação');
  assert.equal(criado.userJid, user);
  assert.deepEqual(criado.identificadores, [user]);
  assert.equal(criado.grupoId, undefined, 'o novo perfil deve ser universal');
  assert.equal(criado.nome, 'Alex');
  assert.equal(criado.idade, 24);
  assert.equal(criado.faixaEtaria, '18+');
  assert.equal(criado.bio, 'Gosto de música.');
  assert.equal(criado.sexo, 'feminino');
  assert.equal(criado.genero, 'mulher');
  assert.equal(criado.preferenciaGenero, 'todos');
  assert.equal(criado.orientacaoSexual, 'bissexual');
  assert.equal(criado.permitirContato, false);
  assert.equal(criado.fotoTipo, 'whatsapp');
  assert.match(enviados.at(-1).payload.text, /PERFIL PPP FOI CRIADO/);
  assert.match(enviados.at(-1).payload.text, /tico-bot\.github\.io\/tico-bot-site\/ppp\.html/);
});

test('cadastro pelo WhatsApp mantém menores na faixa 13–17 sem campos adultos', async t => {
  const pppApi = require('../../../src/routes/api.ppp');
  const pppApiShared = require('../../../src/routes/ppp-api.shared');
  substituir(t, pppApiShared, 'exigirIdentidadeNaRede', async () => true);
  substituir(t, pppApi, 'assertProfileSlotAvailable', async () => true);
  substituir(t, pppApi, 'exigirFotoWhatsApp', async () => true);

  let criado;
  substituir(t, PPPPerfil, 'create', async dados => {
    criado = dados;
    return { ...dados };
  });

  const jid = '5511777777777@s.whatsapp.net';
  const sock = { sendMessage: async () => {} };
  const msg = { key: { remoteJid: jid } };
  await handleCommand(sock, msg, jid, jid, [jid], 'Bia', '!regppp', () => '!');
  for (const resposta of ['Bia', '16', 'pular', 'pular', 'pular', 'todos', 'pular', '1', 'SIM']) {
    await handlePendingMessage(sock, msg, jid, jid, [jid], resposta);
  }

  assert.ok(criado);
  assert.equal(criado.idade, 16);
  assert.equal(criado.faixaEtaria, '13-17');
  assert.equal(criado.orientacaoSexual, undefined);
  assert.equal(criado.permitirContato, false);
});

test('/ppp publica o perfil directamente no grupo', async t => {
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA');
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB');

  substituir(t, PPPPerfil, 'findOne', async query => (
    query.grupoId ? autor : query.codigo === alvo.codigo ? alvo : null
  ));
  substituir(t, PPPPerfil, 'find', () => ({ lean: async () => [alvo] }));
  substituir(t, PPPAcao, 'find', () => ({ select: () => ({ lean: async () => [] }) }));

  const { sock, enviados } = criarSocket();
  const msg = { key: { remoteJid: autor.grupoId, participant: autor.userJid } };
  const handled = await handleCommand(sock, msg, autor.grupoId, autor.userJid, [autor.userJid], autor.nome, '/ppp', () => '/');

  assert.equal(handled, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, autor.grupoId);
  assert.match(enviados[0].payload.text, /Sam/);
  assert.match(enviados[0].payload.text, /pego BBBBBBBB/i);
  assert.match(enviados[0].payload.text, /penso BBBBBBBB/i);
  assert.match(enviados[0].payload.text, /passo BBBBBBBB/i);
});

test('/ppp reconhece cadastro universal usando a identidade PN/LID centralizada', async t => {
  const grupo = 'grupo-universal@g.us';
  const pn = '5511999999999@s.whatsapp.net';
  const lid = '1234567890123@lid';
  const autor = criarPerfil(pn, 'Alex', 'AAAAAAAA', grupo);
  delete autor.grupoId;
  autor.identificadores = [pn];
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB', grupo);

  const readyStateOriginal = mongoose.connection.readyState;
  const resolverOriginal = identidade.resolveIdentityAliases;
  mongoose.connection.readyState = 1;
  let identidadeConsultada;
  identidade.resolveIdentityAliases = async ids => {
    identidadeConsultada = ids;
    return [lid, pn];
  };
  t.after(() => {
    mongoose.connection.readyState = readyStateOriginal;
    identidade.resolveIdentityAliases = resolverOriginal;
  });

  substituir(t, PPPPerfil, 'findOne', async query => {
    const aliasesConsultados = query.$or.flatMap(condicao =>
      condicao.userJid?.$in || condicao.identificadores?.$in || []
    );
    const consultaUniversal = query.grupoId?.$in?.some(valor => valor === null || valor === '');
    return consultaUniversal && aliasesConsultados.includes(pn) ? autor : null;
  });
  substituir(t, PPPPerfil, 'find', () => ({ lean: async () => [alvo] }));
  substituir(t, PPPAcao, 'find', () => ({ select: () => ({ lean: async () => [] }) }));

  const c = criarSocket({
    [grupo]: [{ id: pn }, { id: alvo.userJid }],
  });
  const msg = { key: { remoteJid: grupo, participant: lid } };
  await handleCommand(c.sock, msg, grupo, lid, [], 'Alex', '/ppp', () => '/');

  assert.deepEqual(identidadeConsultada, [lid]);
  assert.equal(c.enviados.length, 1);
  assert.equal(c.enviados[0].jid, grupo);
  assert.match(c.enviados[0].payload.text, /Sam/);
  assert.match(c.enviados[0].payload.text, /BBBBBBBB/);
});

test('/ppp descobre perfis de outros grupos da rede Tico', async t => {
  const grupoA='grupo-a@g.us'; const grupoB='grupo-b@g.us';
  const autor=criarPerfil('5511999999999@s.whatsapp.net','Alex','AAAAAAAA',grupoA);
  const alvo=criarPerfil('5511888888888@s.whatsapp.net','Sam','BBBBBBBB',grupoB);
  substituir(t,PPPPerfil,'findOne',async()=>autor);
  substituir(t,PPPPerfil,'find',()=>({lean:async()=>[alvo]}));
  substituir(t,PPPAcao,'find',()=>({select:()=>({lean:async()=>[]})}));
  const c=criarSocket({
    [grupoA]:[{id:autor.userJid}],
    [grupoB]:[{id:alvo.userJid}],
  });
  const msg={key:{remoteJid:grupoA,participant:autor.userJid}};
  await handleCommand(c.sock,msg,grupoA,autor.userJid,[autor.userJid],'Alex','!ppp',()=> '!');
  assert.equal(c.enviados.length,1);
  assert.equal(c.enviados[0].jid,grupoA);
  assert.match(c.enviados[0].payload.text,/Sam/);
  assert.match(c.enviados[0].payload.text,/BBBBBBBB/);
});

test('!pego regista escolha e confirma Match entre perfis de grupos diferentes sem revelar nomes', async t => {
  const grupoA='grupo-a@g.us'; const grupoB='grupo-b@g.us';
  const autor=criarPerfil('5511999999999@s.whatsapp.net','Alex','AAAAAAAA',grupoA);
  const alvo=criarPerfil('5511888888888@s.whatsapp.net','Sam','BBBBBBBB',grupoB);
  substituir(t,PPPPerfil,'findOne',async query=>query.codigo?alvo:autor);
  let consultas=0;
  substituir(t,PPPAcao,'findOne',()=>({lean:async()=> (++consultas===1 ? null : {escolha:'pega'})}));
  let acaoCriada;
  substituir(t,PPPAcao,'create',async dados=>{acaoCriada=dados;return dados;});
  substituir(t,PPPMatch,'findOne',()=>({lean:async()=>null}));
  substituir(t,PPPMatch,'findOneAndUpdate',async query=>({chave:query.chave}));
  const notificacoes = [];
  substituir(t, Notification, 'updateOne', async (filtro, update) => {
    notificacoes.push({ filtro, dados: update.$setOnInsert });
    return { upsertedCount: 1 };
  });
  const c=criarSocket({
    [grupoA]:[{id:autor.userJid}],
    [grupoB]:[{id:alvo.userJid}],
  });
  const msg={key:{remoteJid:grupoA,participant:autor.userJid}};
  const handled=await handleCommand(c.sock,msg,grupoA,autor.userJid,[autor.userJid],'Alex','!pego BBBBBBBB',()=> '!');
  assert.equal(handled,true);
  assert.equal(acaoCriada.grupoId,grupoB);
  assert.equal(acaoCriada.avaliadorPerfilCodigo,autor.codigo);
  assert.equal(c.enviados.length,1);
  assert.equal(c.enviados[0].jid,grupoA);
  assert.match(c.enviados[0].payload.text,/MATCH CONFIRMADO/);
  assert.equal(notificacoes.length, 2);
  assert.ok(notificacoes.every(item => item.dados.type === 'ppp_match'));
  assert.deepEqual(
    notificacoes.map(item => item.dados.recipientId).sort(),
    [autor.userJid, alvo.userJid].sort(),
  );
  const porDestinatario = new Map(notificacoes.map(item => [item.dados.recipientId, item.dados.actorId]));
  assert.equal(porDestinatario.get(autor.userJid), alvo.userJid);
  assert.equal(porDestinatario.get(alvo.userJid), autor.userJid);
  assert.doesNotMatch(c.enviados[0].payload.text,/Alex|Sam|AAAAAAAA|BBBBBBBB|5511999999999|5511888888888/);
});

test('quando há Match no mesmo grupo, o aviso continua público e anónimo', async t => {
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA');
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB');
  substituir(t, PPPPerfil, 'findOne', async query => query.codigo ? alvo : autor);
  let consultasAcao = 0;
  substituir(t, PPPAcao, 'findOne', () => ({ lean: async () => (++consultasAcao === 1 ? null : { escolha: 'pega' }) }));
  substituir(t, PPPAcao, 'create', async () => ({}));
  substituir(t, PPPMatch, 'findOne', () => ({ lean: async () => null }));
  substituir(t, PPPMatch, 'findOneAndUpdate', async () => ({ chave: 'match-teste' }));
  substituir(t, Notification, 'updateOne', async () => ({ upsertedCount: 1 }));
  const { sock, enviados } = criarSocket();
  const msg = { key: { remoteJid: autor.grupoId, participant: autor.userJid } };
  const handled = await handleCommand(sock, msg, autor.grupoId, autor.userJid, [autor.userJid], autor.nome, '!pego BBBBBBBB', () => '!');
  assert.equal(handled, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, autor.grupoId);
  assert.match(enviados[0].payload.text, /MATCH CONFIRMADO/);
  assert.match(enviados[0].payload.text, /!matchs/);
  assert.doesNotMatch(enviados[0].payload.text, /Alex|Sam|AAAAAAAA|BBBBBBBB|5511999999999|5511888888888/);
});

test('/matchs no privado revela a identidade do Match de qualquer grupo apenas ao participante', async t => {
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA');
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB', 'grupo-b@g.us');
  const match = { participanteA:autor.userJid, participanteB:alvo.userJid, codigoA:autor.codigo, codigoB:alvo.codigo, ativo:true };
  substituir(t, PPPPerfil, 'find', query => ({ lean: async () => query.codigo ? [alvo] : [autor] }));
  substituir(t, PPPMatch, 'find', () => ({ sort: () => ({ limit: () => ({ lean: async () => [match] }) }) }));
  const { sock, enviados } = criarSocket();
  const handled = await handleCommand(sock,{key:{remoteJid:autor.userJid}},autor.userJid,autor.userJid,[autor.userJid],autor.nome,'/matchs',()=> '!');
  assert.equal(handled,true);
  assert.equal(enviados.length,1);
  assert.equal(enviados[0].jid,autor.userJid);
  assert.match(enviados[0].payload.text,/SEUS MATCHES PPP/);
  assert.match(enviados[0].payload.text,/Sam/);
});

test('!pego sem reciprocidade cria notificaÃ§Ã£o PPP anÃ³nima para o perfil interessado', async t => {
  const grupoA = 'grupo-interesse-a@g.us';
  const grupoB = 'grupo-interesse-b@g.us';
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA', grupoA);
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB', grupoB);

  substituir(t, PPPPerfil, 'findOne', async query => query.codigo ? alvo : autor);
  substituir(t, PPPAcao, 'findOne', () => ({ lean: async () => null }));
  substituir(t, PPPAcao, 'create', async () => ({ _id: 'acao-ppp-interesse-001' }));

  const notificacoes = [];
  substituir(t, Notification, 'updateOne', async (filtro, update) => {
    notificacoes.push({ filtro, dados: update.$setOnInsert });
    return { upsertedCount: 1 };
  });

  const c = criarSocket({
    [grupoA]: [{ id: autor.userJid }],
    [grupoB]: [{ id: alvo.userJid }],
  });
  const msg = { key: { remoteJid: grupoA, participant: autor.userJid } };
  await handleCommand(c.sock, msg, grupoA, autor.userJid, [autor.userJid], 'Alex', '!pego BBBBBBBB', () => '!');

  assert.equal(notificacoes.length, 1);
  assert.equal(notificacoes[0].dados.recipientId, alvo.userJid);
  assert.equal(notificacoes[0].dados.actorId, null);
  assert.equal(notificacoes[0].dados.type, 'ppp_interest');
  assert.equal(notificacoes[0].dados.dedupeKey, 'ppp_interest:acao-ppp-interesse-001');
  assert.match(c.enviados[0].payload.text, /Interesse registrado/);
});
