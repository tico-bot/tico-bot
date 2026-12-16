'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const consultas = require('../../../src/handlers/utilidade/consultas');
const textoFun = require('../../../src/handlers/utilidade/texto-fun');

function criarHarness() {
  const enviados = [];
  return {
    enviados,
    sock: {
      async sendMessage(...args) {
        enviados.push(args);
      },
    },
    msg: {
      key: { remoteJid: 'usage-help-test@s.whatsapp.net', id: 'help-1' },
      message: {},
    },
  };
}

function verificarCartao(enviado, comando, titulo) {
  const texto = enviado?.[1]?.text;
  assert.equal(typeof texto, 'string');
  assert.match(texto, /🔥 Tico 🔥/);
  assert.match(texto, new RegExp(titulo));
  assert.match(texto, new RegExp(comando.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.ok(texto.includes('\n'), 'deve usar quebras de linha reais');
  assert.ok(!texto.includes('\\n'), 'não deve exibir barras-n literais');
  return texto;
}

test('/cep, /clima, /moeda e /calcular exibem instruções quando faltam argumentos', async () => {
  const h = criarHarness();

  await consultas.handleCep(h.sock, h.msg, h.msg.key.remoteJid, '/cep');
  verificarCartao(h.enviados.at(-1), '/cep <CEP>', 'CONSULTAR UM CEP');

  await consultas.handleClima(h.sock, h.msg, h.msg.key.remoteJid, '.clima');
  verificarCartao(h.enviados.at(-1), '.clima <cidade>', 'CONSULTAR O CLIMA');

  await consultas.handleMoeda(h.sock, h.msg, h.msg.key.remoteJid, '#moeda 100');
  verificarCartao(h.enviados.at(-1), '#moeda <valor> <origem> <destino>', 'CONVERTER MOEDAS');

  await consultas.handleCalcular(h.sock, h.msg, h.msg.key.remoteJid, '!calcular');
  verificarCartao(h.enviados.at(-1), '!calcular <expressão>', 'USAR A CALCULADORA');
});

test('/traduzir, /qrcode, /encurtar e /inverter explicam o formato e exemplos', async () => {
  const h = criarHarness();

  await consultas.handleTraduzir(h.sock, h.msg, h.msg.key.remoteJid, '/traduzir');
  verificarCartao(h.enviados.at(-1), '/traduzir [idioma-origem] <texto>', 'TRADUZIR UM TEXTO');

  await textoFun.handleQrcode(h.sock, h.msg, h.msg.key.remoteJid, '.qrcode');
  verificarCartao(h.enviados.at(-1), '.qrcode <texto ou link>', 'GERAR UM QR CODE');

  await textoFun.handleEncurtar(h.sock, h.msg, h.msg.key.remoteJid, '#encurtar');
  verificarCartao(h.enviados.at(-1), '#encurtar <link completo>', 'ENCURTAR UM LINK');

  await textoFun.handleReverseText(h.sock, h.msg, h.msg.key.remoteJid, '!inverter');
  verificarCartao(h.enviados.at(-1), '!inverter <texto>', 'INVERTER UM TEXTO');
});

test('/morse e /demorse mostram como codificar e decodificar mensagens', async () => {
  const h = criarHarness();

  await textoFun.handleCodigoMorse(h.sock, h.msg, h.msg.key.remoteJid, '/morse');
  verificarCartao(h.enviados.at(-1), '/morse <texto>', 'CODIFICAR EM CÓDIGO MORSE');

  await textoFun.handleDecodificarMorse(h.sock, h.msg, h.msg.key.remoteJid, '.demorse');
  verificarCartao(h.enviados.at(-1), '.demorse <código Morse>', 'DECODIFICAR CÓDIGO MORSE');
});
