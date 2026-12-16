'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleXpDobro } = require('../../../src/handlers/relacionamento/extra');
const relacionamento = require('../../../src/handlers/relacionamento/index');

const config = {
  CUSTO_XP_DOBRO: 200,
  DURACAO_XP_DOBRO_MS: 60 * 60 * 1000,
};

function criarCenario(opcoes = {}) {
  const grupo = opcoes.grupo || '120363000000000001@g.us';
  const remetente = '5511999999001@s.whatsapp.net';
  const parceiro = '5511999999002@s.whatsapp.net';
  const chave = [grupo, ...[remetente, parceiro].sort()].join('|');
  const relacionamento = { idGrupo: grupo, jidA: remetente, jidB: parceiro, tipo: 'namoro' };
  const relacionamentos = new Map([[chave, relacionamento]]);
  const xpBonusMap = new Map();
  const mensagens = [];
  const chamadas = [];
  let agora = 1_800_000_000_000;
  let bonusPersistido = opcoes.bonusPersistido || null;

  const sock = {
    async sendMessage(...args) { mensagens.push(args); },
  };
  const msg = { key: { remoteJid: grupo, participant: remetente } };

  const deps = {
    config,
    now: () => agora,
    xpBonusMap,
    temXpBonus: key => {
      const bonus = xpBonusMap.get(key);
      if (!bonus?.ativo || bonus.expiry <= agora) {
        xpBonusMap.delete(key);
        return false;
      }
      return true;
    },
    exigirRelacionamento: async (socket, message, destino) => {
      if (opcoes.semRelacionamento) {
        await socket.sendMessage(destino, { text: '💔 Você precisa estar em um relacionamento para ativar o XP Dobro!' }, { quoted: message });
        return null;
      }
      return { key: chave, rel: relacionamento };
    },
    buscarBonusAtivo: async () => bonusPersistido,
    debitarGold: async (...args) => {
      chamadas.push(['debitar', ...args]);
      return opcoes.semSaldo
        ? { ok: false, carteira: { gold: 50 } }
        : { ok: true, carteira: { gold: 800 } };
    },
    salvarBonus: async (key, expiry) => {
      chamadas.push(['salvar', key, expiry]);
      if (opcoes.falhaPersistencia) throw new Error('database unavailable');
      bonusPersistido = { chave: 'bonus:' + key, expiry: new Date(expiry) };
    },
    removerBonus: async key => {
      chamadas.push(['remover', key]);
      bonusPersistido = null;
    },
    estornarGold: async (...args) => {
      chamadas.push(['estornar', ...args]);
    },
    formatarSaldo: valor => String(valor) + ' Pratas',
  };

  return {
    grupo, remetente, parceiro, chave, relacionamento, relacionamentos,
    xpBonusMap, mensagens, chamadas, sock, msg, deps,
    setAgora: valor => { agora = valor; },
    ativar: () => handleXpDobro(sock, msg, grupo, remetente, relacionamentos, deps),
    ativarEm: destino => handleXpDobro(sock, msg, destino, remetente, relacionamentos, deps),
  };
}

test('ativa XP Dobro por uma hora e só marca o bônus após persistência', async () => {
  const c = criarCenario();
  const salvarOriginal = c.deps.salvarBonus;
  c.deps.salvarBonus = async (key, expiry) => {
    assert.equal(c.xpBonusMap.has(key), false, 'o mapa não deve ativar o bônus antes do Mongo confirmar');
    await salvarOriginal(key, expiry);
  };
  await c.ativar();

  assert.equal(c.chamadas.filter(call => call[0] === 'debitar').length, 1);
  assert.equal(c.chamadas.find(call => call[0] === 'debitar')[3], 200);
  assert.equal(c.chamadas.filter(call => call[0] === 'salvar').length, 1);
  assert.equal(c.xpBonusMap.get(c.chave).ativo, true);
  assert.equal(c.xpBonusMap.get(c.chave).expiry - 1_800_000_000_000, config.DURACAO_XP_DOBRO_MS);
  assert.match(c.mensagens[0][1].text, /XP DOBRO ATIVADO/);
  assert.match(c.mensagens[0][1].text, /200 Pratas/);
  assert.match(c.mensagens[0][1].text, /os dois parceiros/);
  assert.match(c.mensagens[0][1].text, /não acumula/);
});

test('não cobra nem estende um bônus que já está ativo em memória', async () => {
  const c = criarCenario();
  c.xpBonusMap.set(c.chave, { ativo: true, expiry: 1_800_000_000_000 + 15 * 60_000 });

  await c.ativar();

  assert.equal(c.chamadas.some(call => call[0] === 'debitar'), false);
  assert.equal(c.chamadas.some(call => call[0] === 'salvar'), false);
  assert.match(c.mensagens[0][1].text, /já está ativo/);
  assert.match(c.mensagens[0][1].text, /nenhuma Prata foi cobrada/);
});

test('restaura da persistência um bônus ativo sem cobrar novamente', async () => {
  const expiry = new Date(1_800_000_000_000 + 30 * 60_000);
  const c = criarCenario({ bonusPersistido: { expiry } });

  await c.ativar();

  assert.equal(c.chamadas.some(call => call[0] === 'debitar'), false);
  assert.equal(c.xpBonusMap.get(c.chave).expiry, expiry.getTime());
  assert.match(c.mensagens[0][1].text, /já está ativo/);
});

test('estorna a cobrança se não conseguir persistir o bônus', async () => {
  const c = criarCenario({ falhaPersistencia: true });

  await c.ativar();

  assert.equal(c.chamadas.filter(call => call[0] === 'debitar').length, 1);
  assert.equal(c.chamadas.filter(call => call[0] === 'estornar').length, 1);
  assert.equal(c.xpBonusMap.has(c.chave), false);
  assert.match(c.mensagens[0][1].text, /Pratas foram estornadas/);
});

test('não cobra quando o remetente não tem Pratas suficientes', async () => {
  const c = criarCenario({ semSaldo: true });

  await c.ativar();

  assert.equal(c.chamadas.filter(call => call[0] === 'debitar').length, 1);
  assert.equal(c.chamadas.some(call => call[0] === 'salvar'), false);
  assert.equal(c.xpBonusMap.has(c.chave), false);
  assert.match(c.mensagens[0][1].text, /Você precisa de/);
});

test('não cobra quando o remetente não tem relacionamento ativo', async () => {
  const c = criarCenario({ semRelacionamento: true });

  await c.ativar();

  assert.equal(c.chamadas.length, 0);
  assert.equal(c.mensagens.length, 1);
  assert.match(c.mensagens[0][1].text, /precisa estar em um relacionamento/);
});
test('a regra de XP usa um único multiplicador para carinhos e surpresas', t => {
  const chave = '120363000000000099@g.us|5511999900001@s.whatsapp.net|5511999900002@s.whatsapp.net';
  const anterior = relacionamento.xpBonus.get(chave);
  t.after(() => {
    if (anterior === undefined) relacionamento.xpBonus.delete(chave);
    else relacionamento.xpBonus.set(chave, anterior);
  });

  relacionamento.xpBonus.set(chave, { ativo: true, expiry: Date.now() + 60_000 });
  assert.deepEqual(relacionamento.calcularXpCasal(chave, 10), { temBonus: true, ganho: 20 });
  assert.deepEqual(relacionamento.calcularXpCasal(chave, 25), { temBonus: true, ganho: 50 });

  relacionamento.xpBonus.set(chave, { ativo: true, expiry: Date.now() - 1 });
  assert.deepEqual(relacionamento.calcularXpCasal(chave, 10), { temBonus: false, ganho: 10 });
  assert.deepEqual(relacionamento.calcularXpCasal(null, 10), { temBonus: false, ganho: 10 });
});
test('não permite ativar o bônus fora do grupo de origem do casal', async () => {
  const c = criarCenario();
  await c.ativarEm('120363000000000002@g.us');

  assert.equal(c.chamadas.length, 0);
  assert.equal(c.xpBonusMap.has(c.chave), false);
  assert.match(c.mensagens[0][1].text, /grupo onde o relacionamento foi iniciado/);
});

test('bloqueia uma segunda ativação enquanto a primeira cobrança está em processamento', async () => {
  const c = criarCenario();
  let liberarDebito;
  c.deps.debitarGold = async (...args) => {
    c.chamadas.push(['debitar', ...args]);
    await new Promise(resolve => { liberarDebito = resolve; });
    return { ok: true, carteira: { gold: 800 } };
  };

  const primeira = c.ativar();
  await new Promise(resolve => setImmediate(resolve));
  const segunda = c.ativar();
  await segunda;

  assert.equal(c.chamadas.filter(call => call[0] === 'debitar').length, 1);
  assert.match(c.mensagens[0][1].text, /já está sendo processada/);
  liberarDebito();
  await primeira;
  assert.equal(c.xpBonusMap.get(c.chave).ativo, true);
});