'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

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

    assert.match(resposta, /🏆 RANKING DE CASAIS/);
    assert.match(resposta, /🥇 \*1º LUGAR\*/);
    assert.match(resposta, /\*Pessoa 1A & Pessoa 1B\*/);
    assert.match(resposta, /XP acumulado: \*1\.200\*/);
    assert.match(resposta, /🥈 \*2º LUGAR\*/);
    assert.match(resposta, /💍 Casamento/);
    assert.match(resposta, /📊 \*SOBRE O RANKING\*/);
    assert.match(resposta, /apenas os relacionamentos deste grupo/);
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

    assert.match(resposta, /Nenhum casal registrado neste grupo ainda/);
  } finally {
    relacionamento.xpCasais.clear();
    for (const [key, xp] of xpOriginal) relacionamento.xpCasais.set(key, xp);
  }
});
