'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const menus = require('./index');

async function executarMenuPPP(opcao = '') {
  const enviados = [];
  const jid = 'ppp-menu-test@g.us';
  const sock = { sendMessage: async (_jid, payload) => enviados.push(payload.text) };
  const msg = { key: { remoteJid: jid }, message: {} };

  await menus.handleMenuPPP(sock, msg, jid, () => '#', opcao);

  assert.equal(enviados.length, 1, 'cada opção deve enviar apenas uma mensagem');
  return enviados[0];
}

test('/menuppp apresenta os comandos do PPP no padrão oficial', async () => {
  const texto = await executarMenuPPP();

  assert.match(texto.split('\n')[0], /^╭─+ ⋆｡°✧°｡⋆ ─+╮$/u);
  assert.match(texto, /┋✦﹝💘 PPP — MENU﹞/i);
  for (const comando of [
    '#regppp <idade> [apelido]', '#nomeppp <nome>', '#sexoppp <orientação>',
    '#fotoppp', '#interesseppp <gênero>', '#numeroppp <número/nenhum>',
    '#filtroppp <+18/-18>', '#ppp', '#pego <ID>', '#penso <ID>',
    '#passo <ID>', '#verppp <ID>', '#mepegam', '#matchs', '#meuppp',
    '#vercontato <ID>', '#rankppp', '#rankpasso', '#rankpenso',
    '#denunciar <ID> <motivo>',
  ]) assert.ok(texto.includes(comando), 'menu PPP deve conter ' + comando);
  assert.match(texto, /Perfis de menores e adultos permanecem separados/);
  assert.match(texto, /maiores de 18 anos/);
  assert.match(texto, /consentimento mútuo/);
  assert.doesNotMatch(texto, /Criar e editar seu perfil|Ver perfis e consultar Matches|━━━━━━━━━━━━/);
});

test('/menuppp 1 mantém os comandos de cadastro, personalização e preferências', async () => {
  const texto = await executarMenuPPP('1');

  assert.match(texto, /PPP 1 — PERFIL/i);
  for (const comando of [
    '#regppp', '#nomeppp', '#idadeppp', '#generoppp', '#sexoppp',
    '#fotoppp', '#pppbio', '#interesseppp', '#numeroppp',
    '#filtroppp', '#sairppp'
  ]) {
    assert.ok(texto.includes(comando), 'o primeiro submenu deve conter ' + comando);
  }
  assert.match(texto, /CADASTRO/);
  assert.match(texto, /PERSONALIZAÇÃO/);
  assert.match(texto, /PREFERÊNCIAS/);
  assert.doesNotMatch(texto, /responda com imagem/i);
  assert.match(texto, /#menuppp/);
  assert.doesNotMatch(texto, /actualize seus dados e configure suas preferências/i);
});

test('/menuppp 2 mantém descoberta e Matches em dois blocos curtos', async () => {
  const texto = await executarMenuPPP('2');

  assert.match(texto, /PPP 2 — DESCOBERTA/i);
  for (const comando of [
    '#ppp', '#pegopensopasso', '#pego', '#penso', '#passo',
    '#verppp', '#mepegam', '#matchs', '#meuppp', '#vercontato'
  ]) {
    assert.ok(texto.includes(comando), 'o segundo submenu deve conter ' + comando);
  }
  assert.match(texto, /DESCOBRIR PERFIS/);
  assert.match(texto, /MATCHES/);
  assert.match(texto, /#vercontato <ID>/);
  assert.doesNotMatch(texto, /privado, 18\+/);
  assert.match(texto, /#menuppp/);
});

test('/menuppp 3 mantém rankings, denúncia e as regras essenciais de segurança', async () => {
  const texto = await executarMenuPPP('3');

  assert.match(texto, /PPP 3 — RANKINGS/i);
  for (const comando of ['#rankppp', '#rankpasso', '#rankpenso', '#denunciar']) {
    assert.ok(texto.includes(comando), 'o terceiro submenu deve conter ' + comando);
  }
  assert.match(texto, /13–17: só perfis 13–17\. 18\+: só adultos/);
  assert.match(texto, /Orientação e contacto: apenas 18\+/);
  assert.match(texto, /Número oculto por padrão/);
  assert.match(texto, /Contacto exige Match e consentimento mútuo/);
  assert.match(texto, /continuar nos grupos de origem/);
  assert.match(texto, /Match público não revela identidades/);
  assert.match(texto, /Preferências e filtro são definidos no privado/);
  assert.match(texto, /idade é declarada; o Tico não a verifica/);
  assert.match(texto, /#menuppp/);
});

test('/menuppp com opção inválida retorna ao índice completo', async () => {
  const texto = await executarMenuPPP('4');

  assert.match(texto, /Opção inválida/i);
  assert.match(texto, /#regppp/);
  assert.match(texto, /#denunciar/);
});

test('/menuppp usa botões para escolher as três secções quando o modo interativo está activo', async () => {
  const enviados = [];
  let relayed = null;
  const jid = 'ppp-menu-interativo@g.us';
  const sock = {
    sendMessage: async (_jid, payload) => enviados.push(payload),
    relayMessage: async (destino, message, options) => { relayed = { destino, message, options }; },
  };
  const msg = { key: { remoteJid: jid }, message: {} };

  await menus.handleMenuPPP(sock, msg, jid, () => '#', '', { modoInterface: 'interativo' });

  assert.equal(enviados.length, 0);
  assert.equal(relayed.destino, jid);
  const interactive = relayed.message.interactiveMessage;
  assert.match(interactive.body.text, /CADASTRO E PERFIL/);
  assert.match(interactive.body.text, /DESCOBRIR E MATCHES/);
  assert.match(interactive.body.text, /RANKINGS E SEGURANÇA/);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => JSON.parse(button.buttonParamsJson).id),
    ['tico:menuppp:1', 'tico:menuppp:2', 'tico:menuppp:3']
  );
  assert.equal(relayed.options.additionalNodes[0].tag, 'biz');
});

test('/menuppp 2 mantém o conteúdo informativo e mostra um botão para voltar', async () => {
  let relayed = null;
  const jid = 'ppp-menu-interativo@g.us';
  const sock = {
    async sendMessage() {},
    async relayMessage(destino, message, options) { relayed = { destino, message, options }; },
  };
  const msg = { key: { remoteJid: jid }, message: {} };

  await menus.handleMenuPPP(sock, msg, jid, () => '#', '2', { modoInterface: 'interativo' });

  const interactive = relayed.message.interactiveMessage;
  assert.match(interactive.body.text, /DESCOBRIR PERFIS/);
  assert.match(interactive.body.text, /#pego/);
  assert.match(interactive.body.text, /#penso/);
  assert.match(interactive.body.text, /#passo/);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => JSON.parse(button.buttonParamsJson).id),
    ['tico:menuppp:back']
  );
});
