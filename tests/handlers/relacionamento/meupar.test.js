'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const LidMapping = require('../../../src/models/LidMapping');
const relacionamento = require('../../../src/handlers/relacionamento/index');
const { handleMeuPar } = require('../../../src/handlers/relacionamento/extra');

const grupo = '120363000000000000@g.us';
const remetente = '5565999990000@s.whatsapp.net';
const parceiro = '5511999990000@s.whatsapp.net';
const chave = [grupo, ...[remetente, parceiro].sort()].join('|');

test('meupar mostra parceiro, tipo, data, tempo juntos, XP e classificacao', async t => {
  const originalFind = LidMapping.find;
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });
  t.after(() => { LidMapping.find = originalFind; });

  const xpAnterior = relacionamento.xpCasais.get(chave);
  relacionamento.xpCasais.set(chave, 175);
  t.after(() => {
    if (xpAnterior === undefined) relacionamento.xpCasais.delete(chave);
    else relacionamento.xpCasais.set(chave, xpAnterior);
  });

  const desde = new Date('2024-05-17T12:00:00.000Z');
  const relacionamentos = new Map([[chave, {
    tipo: 'namoro',
    jidA: remetente,
    jidB: parceiro,
    desde,
    idGrupo: grupo,
  }]]);
  const mensagens = [];
  const sock = {
    getName: jid => jid === parceiro ? 'Ana' : null,
    async sendMessage(...args) { mensagens.push(args); },
  };
  const msg = { key: { remoteJid: grupo, participant: remetente }, message: {} };

  await handleMeuPar(sock, msg, grupo, remetente, relacionamentos);

  assert.equal(mensagens.length, 1);
  const texto = mensagens[0][1].text;
  assert.ok(texto.includes('\n'), 'a mensagem deve conter quebras de linha reais');
  assert.equal(texto.includes('\\n'), false, 'nao deve exibir sequencias literais de barra-n');
  assert.ok(texto.includes(String.fromCodePoint(0x1F496)), 'deve preservar o emoji do cabecalho');
  assert.match(texto, /SEU PAR E SEU RELACIONAMENTO/);
  assert.match(texto, /\*Parceiro\(a\):\* \*Ana\*/);
  assert.match(texto, /\*Tipo de relacionamento:\* Namoro/);
  assert.match(texto, /\*Juntos desde:\*/);
  assert.match(texto, /\*Tempo juntos:\*/);
  assert.match(texto, /\*XP acumulado pelo casal:\* 175 XP/);
  assert.match(texto, /Faixa atual:/);
});
