'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  handleLoja,
  CATEGORIAS_LOJA_INTERATIVA,
  CATEGORIAS_LOJA_CASAL,
} = require('../../../../src/handlers/diversao/economia/loja');
const { ITENS_LOJA } = require('../../../../src/config/economia');

const GROUP = '120363000000000000@g.us';
const USER = '5511888888888:3@s.whatsapp.net';

function criarSocket() {
  const eventos = [];
  return {
    eventos,
    user: { id: USER },
    async sendMessage(jid, payload) {
      eventos.push({ tipo: 'sendMessage', jid, payload });
    },
    async relayMessage(jid, message, options) {
      eventos.push({ tipo: 'relayMessage', jid, message, options });
    },
  };
}

test('lojacasal oferece a vela necessária para usar /serenata', () => {
  assert.deepEqual(ITENS_LOJA.vela, {
    nome: 'Vela Aromática',
    preco: 90,
    categoria: 'casal',
  });
  assert.ok(CATEGORIAS_LOJA_CASAL['🕯️ EXPERIÊNCIAS ROMÂNTICAS'].includes('vela'));
  assert.ok(CATEGORIAS_LOJA_INTERATIVA.couple.itens.includes('vela'));

  for (const key of CATEGORIAS_LOJA_INTERATIVA.couple.itens) {
    assert.ok(ITENS_LOJA[key], 'item ' + key + ' precisa existir no catálogo de compras');
  }
});

test('menu /loja interactivo apresenta apenas categorias e não realiza compras', async () => {
  const sock = criarSocket();
  await handleLoja(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!', {
    modoInterface: 'interativo',
  });

  assert.equal(sock.eventos.length, 1);
  const evento = sock.eventos[0];
  assert.equal(evento.tipo, 'relayMessage');
  const interactive = evento.message.interactiveMessage;
  const native = interactive.nativeFlowMessage.buttons[0];
  assert.equal(native.name, 'single_select');
  assert.match(interactive.body.text, /BEM-VINDO À LOJA/);
  assert.match(interactive.body.text, /COMO FUNCIONA A COMPRA/);
  assert.match(interactive.body.text, /saldo não é debitado/);
  assert.match(interactive.body.text, /inventario/);
  assert.match(interactive.body.text, /vender/);
  const rows = JSON.parse(native.buttonParamsJson).sections[0].rows;
  assert.deepEqual(rows.map(row => row.id), [
    'tico:shop:category:food',
    'tico:shop:category:pets',
    'tico:shop:category:family',
    'tico:shop:category:couple',
    'tico:shop:category:tech',
  ]);
});

test('catálogo familiar contém alimentos e brinquedos com inventário exclusivo', () => {
  const itensEsperados = [
    'papinha', 'leiteinfantil', 'frutas', 'sopa', 'refeicao',
    'blocos', 'bolainfantil', 'boneca', 'peluciafamilia', 'livroinfantil',
  ];
  assert.deepEqual(CATEGORIAS_LOJA_INTERATIVA.family.itens, itensEsperados);
  for (const key of itensEsperados) {
    assert.ok(ITENS_LOJA[key], 'item ' + key + ' precisa existir no catálogo');
    assert.match(ITENS_LOJA[key].categoria, /^familia/u);
  }
});

test('menu /loja tradicional continua a enviar a lista em texto', async () => {
  const sock = criarSocket();
  await handleLoja(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!', {
    modoInterface: 'tradicional',
  });

  assert.equal(sock.eventos.length, 1);
  assert.equal(sock.eventos[0].tipo, 'sendMessage');
  assert.match(sock.eventos[0].payload.text, /CATEGORIAS DISPONÍVEIS/);
  assert.match(sock.eventos[0].payload.text, /lojafood/);
  assert.match(sock.eventos[0].payload.text, /lojafamilia/);
  assert.match(sock.eventos[0].payload.text, /buy <nome_item>/);
});
