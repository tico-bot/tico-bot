'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizarGatilho,
  correspondeGatilho,
  selecionarGatilho,
  deveProcessarMensagem,
  adquirirCooldown,
  liberarCooldown,
  limparCooldowns,
  invalidarCacheGatilhos,
  processarMensagemGatilho,
  COOLDOWN_MS,
} = require('../../../src/services/tico-security/gatilhos');
const GatilhoGrupo = require('../../../src/models/groups/GatilhoGrupo');
const { obterFraseEResposta } = require('../../../src/handlers/grupo/gatilhos');

test('normaliza acentos, caixa e pontuação sem perder as palavras', () => {
  assert.equal(normalizarGatilho('  BOM   DIA!!! '), 'bom dia');
  assert.equal(normalizarGatilho('coração'), 'coracao');
});

test('reconhece uma frase inteira dentro de uma mensagem maior', () => {
  assert.equal(correspondeGatilho('Olá, bom dia pessoal!', 'bom dia'), true);
  assert.equal(correspondeGatilho('bom dia', 'bom dia'), true);
});

test('não dispara quando a frase aparece como parte de outra palavra', () => {
  assert.equal(correspondeGatilho('coisa interessante', 'oi'), false);
  assert.equal(correspondeGatilho('bom diaaaa', 'bom dia'), false);
});

test('escolhe o gatilho mais específico quando duas frases coincidem', () => {
  const selecionado = selecionarGatilho('bom dia pessoal', [
    { frase: 'bom', resposta: 'resposta curta' },
    { frase: 'bom dia', resposta: 'resposta específica' },
  ]);
  assert.equal(selecionado?.resposta, 'resposta específica');
});

test('ignora grupos desativados, conversas privadas, comandos e mensagens próprias', () => {
  const base = {
    jid: '12345-67890@g.us',
    enabled: true,
    text: 'bom dia',
    senderJid: '5511999999999@s.whatsapp.net',
  };
  assert.equal(deveProcessarMensagem(base), true);
  assert.equal(deveProcessarMensagem({ ...base, enabled: false }), false);
  assert.equal(deveProcessarMensagem({ ...base, jid: '5511999999999@s.whatsapp.net' }), false);
  assert.equal(deveProcessarMensagem({ ...base, isCommand: true }), false);
  assert.equal(deveProcessarMensagem({ ...base, fromMe: true }), false);
  assert.equal(deveProcessarMensagem({ ...base, senderJid: null }), false);
  assert.equal(deveProcessarMensagem({ ...base, senderJid: 'user@invalid' }), false);
  assert.equal(deveProcessarMensagem({ ...base, senderJid: '1234567890@lid' }), true);
});

test('aplica cooldown por gatilho e libera novamente após o intervalo', () => {
  limparCooldowns();
  assert.equal(adquirirCooldown('grupo:oi', 1000), true);
  assert.equal(adquirirCooldown('grupo:oi', 1001), false);
  assert.equal(adquirirCooldown('grupo:oi', 1000 + COOLDOWN_MS + 1), true);
  assert.equal(liberarCooldown('grupo:oi'), true);
  assert.equal(adquirirCooldown('grupo:oi', 1000 + COOLDOWN_MS + 2), true);
  limparCooldowns();
});

test('separa frase e resposta pelo primeiro delimitador', () => {
  assert.deepEqual(obterFraseEResposta('add bom dia | Olá | tudo bem?'), {
    frase: 'bom dia',
    resposta: 'Olá | tudo bem?',
  });
  assert.equal(obterFraseEResposta('add sem resposta'), null);
});

test('usa cache do grupo e invalida a consulta após alterações', async () => {
  const idGrupo = '98765-43210@g.us';
  const originalFindOne = GatilhoGrupo.findOne;
  let consultas = 0;
  const envios = [];
  const msg = {
    key: { remoteJid: idGrupo, participant: '5511999999999@s.whatsapp.net', fromMe: false },
  };
  const sock = {
    sendMessage: async (...args) => { envios.push(args); },
  };

  GatilhoGrupo.findOne = query => {
    consultas++;
    assert.deepEqual(query, { idGrupo });
    return {
      lean: async () => ({
        gatilhos: [{ frase: 'bom dia', fraseNormalizada: 'bom dia', resposta: 'Olá!' }],
      }),
    };
  };

  try {
    invalidarCacheGatilhos(idGrupo);
    limparCooldowns();
    const options = {
      sock,
      msg,
      jid: idGrupo,
      texto: 'bom dia, pessoal',
      cfgGrupo: { gatilhosAtivo: true },
      senderJid: msg.key.participant,
    };

    assert.equal(await processarMensagemGatilho(options), true);
    assert.equal(consultas, 1);
    limparCooldowns();
    assert.equal(await processarMensagemGatilho(options), true);
    assert.equal(consultas, 1);
    assert.equal(envios.length, 2);

    invalidarCacheGatilhos(idGrupo);
    limparCooldowns();
    assert.equal(await processarMensagemGatilho(options), true);
    assert.equal(consultas, 2);
    assert.equal(envios.length, 3);
  } finally {
    GatilhoGrupo.findOne = originalFindOne;
    invalidarCacheGatilhos(idGrupo);
    limparCooldowns();
  }
});
