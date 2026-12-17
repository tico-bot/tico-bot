'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');

const relacionamento = require('../../../src/handlers/relacionamento/index');
const { handleRankCasais } = require('../../../src/handlers/relacionamento/extra');

const jid = 'rankcasais-test@g.us';
const msg = { key: { remoteJid: jid }, message: {} };

test('/rankcasais organiza a classificação por XP e limita aos dez primeiros do grupo', async () => {
  const xpOriginal = new Map(relacionamento.xpCasais);
  const relacionamentos = new Map();
  let resposta = '';

  try {
    relacionamento.xpCasais.clear();

    for (let indice = 1; indice <= 12; indice += 1) {
      const key = jid + '|pessoa' + indice + 'A@s.whatsapp.net|pessoa' + indice + 'B@s.whatsapp.net';
      relacionamentos.set(key, {
        tipo: indice % 2 === 0 ? 'casamento' : 'namoro',
        nomeA: 'Pessoa ' + indice + 'A',
        nomeB: 'Pessoa ' + indice + 'B',
      });
      relacionamento.xpCasais.set(key, (13 - indice) * 100);
    }

    const keyOutroGrupo = 'outro-grupo@g.us|pessoaX@s.whatsapp.net|pessoaY@s.whatsapp.net';
    relacionamentos.set(keyOutroGrupo, {
      tipo: 'casamento',
      nomeA: 'Casal de outro grupo',
      nomeB: 'Não deve aparecer',
    });
    relacionamento.xpCasais.set(keyOutroGrupo, 999999);

    const sock = {
      sendMessage: async (_jid, payload) => {
        resposta = payload.text;
      },
    };

    await handleRankCasais(sock, msg, jid, relacionamentos);

    const linhas = resposta.split('\n');
    const moldura = '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓';
    const molduraInferior = '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛';
    assert.equal(linhas[0], moldura);
    assert.equal(linhas[1], '┋✦ 🏆 RANKING DE CASAIS ✦');
    assert.equal(linhas[2], molduraInferior);
    assert.equal(linhas[4], '┋✧ 💞 CLASSIFICAÇÃO DO GRUPO ✧');
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
    assert.ok(linhas.includes('┋• 🥇 *1º LUGAR*'));
    assert.ok(linhas.includes('┋✧ Pessoa 1A & Pessoa 1B ✧'));
    assert.ok(linhas.includes('┋• ⭐ XP acumulado: *1.200*'));
    assert.ok(linhas.includes('┋• 🥈 *2º LUGAR*'));
    assert.ok(linhas.includes('┋• 💍 Casamento'));
    assert.ok(linhas.includes('┋✧ 📊 SOBRE O RANKING ✧'));
    assert.ok(linhas.includes('┋• O ranking considera apenas os relacionamentos deste grupo.'));
    assert.match(resposta, /Pessoa 10A & Pessoa 10B/);
    assert.doesNotMatch(resposta, /Pessoa 11A|Pessoa 12A|Casal de outro grupo/);
  } finally {
    relacionamento.xpCasais.clear();
    for (const [key, xp] of xpOriginal) relacionamento.xpCasais.set(key, xp);
  }
});

test('/rankcasais informa quando o grupo ainda não possui casais', async () => {
  const xpOriginal = new Map(relacionamento.xpCasais);
  let resposta = '';

  try {
    relacionamento.xpCasais.clear();

    const sock = {
      sendMessage: async (_jid, payload) => {
        resposta = payload.text;
      },
    };

    await handleRankCasais(sock, msg, jid, new Map());

    const linhas = resposta.split('\n');
    assert.equal(linhas[1], '┋✦ 🏆 RANKING DE CASAIS ✦');
    assert.ok(linhas.includes('┋• 💔 Nenhum casal registrado neste grupo ainda!'));
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  } finally {
    relacionamento.xpCasais.clear();
    for (const [key, xp] of xpOriginal) relacionamento.xpCasais.set(key, xp);
  }
});
