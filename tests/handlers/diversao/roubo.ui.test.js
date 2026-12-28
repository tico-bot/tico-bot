'use strict';

const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const test = require('node:test');
const stringWidth = require('string-width');
const {
  formatarCartaoRoubo,
  formatarCabecalhoEquipamento,
  FALAS_VARIADAS,
  handleMenuRoubo,
  handleMenuSec,
} = require('../../../src/handlers/diversao/roubo');

test('cartão do sistema de roubo compacta o título e alinha o rodapé', () => {
  const mensagem = formatarCartaoRoubo('✅ ROUBO BEM-SUCEDIDO!', '💰 Valor roubado: *100 Pratas*');
  const linhas = mensagem.split('\n');

  assert.equal(linhas[0], '┏━ ✅ ROUBO BEM-SUCEDIDO! ━┓');
  assert.equal(linhas[1], '💰 Valor roubado: *100 Pratas*');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
});

test('!menuroubar usa cabeçalho compacto e conserva os comandos da loja', async () => {
  const mensagens = [];
  const sock = { async sendMessage(_jid, payload) { mensagens.push(payload); } };
  const msg = { key: { remoteJid: '120363000000000001@g.us' } };

  await handleMenuRoubo(sock, msg, msg.key.remoteJid, () => '!');

  const texto = mensagens[0].text;
  const linhas = texto.split('\n');
  assert.equal(linhas[0], '╭────── ⋆｡°✧°｡⋆ ──────╮');
  assert.match(juntarContinuacoesVisuais(texto), /🎭 LOJA DE ROUBO/u);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.find(linha => linha.startsWith('╰'))));
  assert.match(juntarContinuacoesVisuais(texto), /!buyroubo <chave>/u);
  assert.match(juntarContinuacoesVisuais(texto), /!roubarbanco/u);
  assert.match(juntarContinuacoesVisuais(texto), /!policia/u);
});

test('!menusec usa cabeçalho compacto e mantém as instruções de defesa', async () => {
  const mensagens = [];
  const sock = { async sendMessage(_jid, payload) { mensagens.push(payload); } };
  const msg = { key: { remoteJid: '120363000000000002@g.us' } };

  await handleMenuSec(sock, msg, msg.key.remoteJid, () => '!');

  const texto = mensagens[0].text;
  const linhas = texto.split('\n');
  assert.equal(linhas[0], '╭────── ⋆｡°✧°｡⋆ ──────╮');
  assert.match(juntarContinuacoesVisuais(texto), /🔐 LOJA DE SEGURANÇA/u);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.find(linha => linha.startsWith('╰'))));
  assert.match(juntarContinuacoesVisuais(texto), /!buysec <chave>/u);
  assert.match(juntarContinuacoesVisuais(texto), /!equiparsec <chave>/u);
  assert.match(juntarContinuacoesVisuais(texto), /mantém pelo menos 10% de chance/u);
});


test('as seis variantes de equipamento e defesa usam o cabeçalho decorativo e preservam o corpo', () => {
  const cabecalhoSuperior = '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓';
  const cabecalhoInferior = '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛';
  const casos = [
    {
      categoria: 'equiparRouboSucesso',
      dados: {
        itemInfo: { nome: '🪢 Corda Ninja', bonus: 35 },
        qtd: 1,
        taxaRoubo: 85,
        taxaBanco: 95,
        ferramentaBanco: false,
        destino: '!roubar @pessoa',
      },
    },
    {
      categoria: 'equiparSecSucesso',
      dados: {
        itemInfo: { nome: '🔐 Cofre Forte', defesa: 15 },
        qtd: 1,
      },
    },
  ];

  let totalVariantes = 0;
  for (const { categoria, dados } of casos) {
    for (const gerarMensagem of FALAS_VARIADAS[categoria]) {
      const original = gerarMensagem(dados);
      const [tituloOriginal, ...linhasCorpo] = original.split('\n');
      const titulo = tituloOriginal.replace(/\*/gu, '').trim().toUpperCase();
      const corpoEsperado = linhasCorpo.map((linha) => (
        linha.trim() ? `┋• ${linha}` : '┋'
      ));
      const esperado = [
        cabecalhoSuperior,
        `┋✦ ${titulo} ✦`,
        cabecalhoInferior,
        ...corpoEsperado,
        `┋${'━'.repeat(28)}`,
      ].join('\n');

      assert.equal(formatarCabecalhoEquipamento(original), esperado);
      totalVariantes += 1;
    }
  }

  assert.equal(totalVariantes, 6);
});
