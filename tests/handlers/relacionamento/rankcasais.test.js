'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const relacionamento = require('../../../src/handlers/relacionamento/index');
const { handleRankCasais } = require('../../../src/handlers/relacionamento/extra');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const LidMapping = require('../../../src/models/LidMapping');
const { juntarContinuacoesVisuais, normalizarTextoFormatado } = require('../../helpers/texto-formatado');

const jid = '120363000001234567@g.us';
const msg = { key: { remoteJid: jid }, message: {} };
const pn = n => '5511' + String(n).padStart(9, '0') + '@s.whatsapp.net';
const lid = n => String(n).padStart(15, '1') + '@lid';
const keyFor = (group, a, b) => [group, ...[a, b].sort()].join('|');

function harness(t) {
  const xpOriginal = new Map(relacionamento.xpCasais);
  relacionamento.xpCasais.clear();
  t.after(() => {
    relacionamento.xpCasais.clear();
    for (const [key, xp] of xpOriginal) relacionamento.xpCasais.set(key, xp);
  });
  const relacionamentos = new Map();
  const enviados = [];
  const sock = envolverSocketTico({ sendMessage: async (_jid, payload, options) => enviados.push({ payload, options }) });
  const add = (a, b, nomeA, nomeB, xp, tipo = 'namoro', group = jid) => {
    const key = keyFor(group, a, b);
    relacionamentos.set(key, { tipo, nomeA, nomeB, jidA: a, jidB: b });
    relacionamento.xpCasais.set(key, xp);
  };
  const run = async () => {
    await handleRankCasais(sock, msg, jid, relacionamentos);
    assert.equal(enviados.length, 1);
    assert.deepEqual(enviados[0].options, { quoted: msg });
    assert.equal(enviados[0].payload.mentions, undefined, 'ranking não notifica os casais');
    return enviados[0].payload.text;
  };
  return { add, run, relacionamentos };
}

function assertMoldura(texto) {
  const linhas = texto.split('\n');
  const headerFinal = linhas.findIndex(linha => linha.startsWith('┗┉'));
  assert.ok(headerFinal > 1);
  assert.match(juntarContinuacoesVisuais(linhas.slice(1, headerFinal).join('\n')), /🏆 RANKING DE CASAIS/u);
  assert.equal(linhas.filter(linha => linha.startsWith('┏┉')).length, 1);
  assert.equal(linhas.filter(linha => linha.startsWith('┗┉')).length, 1);
  assert.ok(linhas[0].startsWith('┏┉'));
  assert.ok(linhas.at(-1).startsWith('┋━'));
  assert.ok(stringWidth(linhas[0]) <= 22);
  assert.ok(stringWidth(linhas.at(-1)) <= 22);
}

test('/rankcasais ordena XP, limita aos dez primeiros e separa cada casal em linhas', async t => {
  const h = harness(t);
  for (let i = 12; i >= 1; i--) {
    h.add(pn(i * 2), pn(i * 2 + 1), 'Pessoa ' + i + 'A', 'Pessoa ' + i + 'B', (13 - i) * 100, i % 2 ? 'namoro' : 'casamento');
  }
  h.add(pn(100), pn(101), 'Casal de outro grupo', 'Não deve aparecer', 999999, 'casamento', '120363000009999999@g.us');

  const texto = await h.run();
  assertMoldura(texto);
  const linhas = texto.split('\n');
  assert.ok(linhas.includes('┋• Pessoa 1A'));
  assert.ok(linhas.includes('┋• & Pessoa 1B'));
  assert.match(normalizarTextoFormatado(texto), /🥇 \*1º lugar\*.*Pessoa 1A.*& Pessoa 1B.*Namoro · 1\.200 XP/u);
  assert.match(normalizarTextoFormatado(texto), /🥈 \*2º lugar\*.*Pessoa 2A.*& Pessoa 2B.*Casamento · 1\.100 XP/u);
  assert.ok(linhas.includes('┋• *10º lugar*'));
  assert.doesNotMatch(texto, /Pessoa 11A|Pessoa 12A|Casal de outro grupo|SOBRE O RANKING/u);
});

test('/rankcasais informa grupo sem casais sem repetir seções', async t => {
  const h = harness(t);
  const texto = await h.run();
  assertMoldura(texto);
  assert.match(normalizarTextoFormatado(texto), /Nenhum casal registrado neste grupo ainda!/u);
  assert.doesNotMatch(texto, /1º lugar|Top 10/u);
});

test('/rankcasais conserva a ordem de entrada para empates e não expõe JIDs como nomes', async t => {
  const h = harness(t);
  h.add(pn(10), pn(11), 'Primeiro Casal', 'Parceiro Um', 100, 'casamento');
  h.add(pn(12), pn(13), 'Segundo Casal', 'Parceiro Dois', 100);
  h.add(pn(14), pn(15), 'Terceiro Casal', 'Parceiro Três', 0);
  const texto = await h.run();
  assert.ok(texto.indexOf('Primeiro Casal') < texto.indexOf('Segundo Casal'));
  assert.ok(texto.indexOf('Segundo Casal') < texto.indexOf('Terceiro Casal'));
  assert.doesNotMatch(texto, /@s\.whatsapp\.net|@lid/u);
});

test('/rankcasais agrupa somente equivalências PN/LID verificadas sem somar XP duplicado', async t => {
  const h = harness(t);
  const find = LidMapping.find;
  t.after(() => { LidMapping.find = find; });
  let encontrou = 0;
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => {
      encontrou++;
      return [
        { lid: lid(20), pn: pn(20), source: 'group_metadata' },
        { lid: lid(30), pn: pn(30), source: 'message' },
      ];
    },
  });
  h.add(pn(20), pn(21), 'Registro antigo', 'Par antigo', 900, 'namoro');
  h.add(pn(21), lid(20), 'Par atual', 'Registro atual', 1200, 'casamento');
  // Sem verificação da equivalência, os dois vínculos separados não são fundidos.
  h.add(pn(30), pn(31), 'PN distinto', 'Par PN', 100);
  h.add(lid(30), pn(31), 'LID distinto', 'Par LID', 99);
  // Dois identificadores confirmados da mesma pessoa não formam um casal.
  h.add(pn(20), lid(20), 'Autovínculo', 'Inválido', 999999);
  const texto = await h.run();
  assert.equal(encontrou, 1);
  assert.match(normalizarTextoFormatado(texto), /Par atual.*& Registro atual.*Casamento · 1\.200 XP/u);
  assert.doesNotMatch(texto, /Registro antigo|2\.100 XP|Autovínculo/u);
  assert.match(texto, /PN distinto/u);
  assert.match(texto, /LID distinto/u);
});

test('/rankcasais mantém nomes longos legíveis e não permite que o nome injete uma moldura', async t => {
  const h = harness(t);
  h.add(pn(41), pn(42), 'Nome composto muito comprido para ocupar uma única linha', 'Outro nome\n┏┉ falso', 200);
  const texto = await h.run();
  assertMoldura(texto);
  assert.match(normalizarTextoFormatado(texto), /Nome composto muito comprido para ocupar uma única linha/u);
  assert.match(normalizarTextoFormatado(texto), /Outro nome falso/u);
  assert.doesNotMatch(texto, /┏┉ falso/u);
  assert.ok(texto.split('\n').every(linha => stringWidth(linha) <= 34));
});
