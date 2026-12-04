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
  assert.equal(enviados.length, 1, 'cada chamada deve apresentar somente o menu solicitado');
  return enviados[0];
}

test('/menuppp apresenta uma central organizada com três submenus e suas descrições', async () => {
  const texto = await executarMenuPPP();

  assert.match(texto, /CENTRAL DE MENUS/i);
  assert.match(texto, /1\. CADASTRO E PERFIL/i);
  assert.match(texto, /2\. DESCOBRIR E MATCHES/i);
  assert.match(texto, /3\. RANKINGS E SEGURANÇA/i);
  assert.match(texto, /#menuppp 1/);
  assert.match(texto, /#menuppp 2/);
  assert.match(texto, /#menuppp 3/);
  assert.match(texto, /Crie seu perfil/i);
  assert.match(texto, /Explore perfis de todos os grupos/i);
  assert.match(texto, /regras de privacidade/i);
  assert.doesNotMatch(texto, /#regppp/);
});

test('/menuppp 1 apresenta cadastro e personalização sem misturar as outras áreas', async () => {
  const texto = await executarMenuPPP('1');

  assert.match(texto, /1: CADASTRO E PERFIL/i);
  for (const comando of ['#regppp', '#nomeppp', '#idadeppp', '#generoppp', '#sexoppp', '#interesseppp', '#numeroppp', '#fotoppp', '#pppbio', '#filtroppp', '#sairppp']) {
    assert.ok(texto.includes(comando), 'o primeiro submenu deve conter ' + comando);
  }
  assert.match(texto, /#menuppp/);
  assert.doesNotMatch(texto, /#rankppp/);
});

test('/menuppp 2 apresenta descoberta e Matches', async () => {
  const texto = await executarMenuPPP('2');

  assert.match(texto, /2: DESCOBRIR E MATCHES/i);
  for (const comando of ['#ppp', '#pegopensopasso', '#pego', '#penso', '#passo', '#verppp', '#mepegam', '#matchs', '#vercontato', '#meuppp']) {
    assert.ok(texto.includes(comando), 'o segundo submenu deve conter ' + comando);
  }
  assert.match(texto, /#menuppp/);
  assert.doesNotMatch(texto, /#rankppp/);
});

test('/menuppp 3 apresenta rankings, denúncias e regras de segurança', async () => {
  const texto = await executarMenuPPP('3');

  assert.match(texto, /3: RANKINGS E SEGURANÇA/i);
  for (const comando of ['#rankppp', '#rankpasso', '#rankpenso', '#denunciar']) {
    assert.ok(texto.includes(comando), 'o terceiro submenu deve conter ' + comando);
  }
  assert.match(texto, /Menores de 13 a 17 anos só recebem perfis de 13 a 17/i);
  assert.match(texto, /orientação sexual só pode ser preenchida em perfis adultos/i);
  assert.match(texto, /número fica oculto por padrão/i);
  assert.match(texto, /outros grupos onde o Tico participa/i);
  assert.match(texto, /ambos os perfis adultos autorizaram a partilha/i);
  assert.match(texto, /preferência de gênero e o filtro de idade são configurados no privado/i);
  assert.match(texto, /#menuppp/);
});

test('/menuppp com uma opção inválida retorna à central e explica as opções aceites', async () => {
  const texto = await executarMenuPPP('4');

  assert.match(texto, /Opção inválida/i);
  assert.match(texto, /#menuppp 1/);
  assert.match(texto, /#menuppp 2/);
  assert.match(texto, /#menuppp 3/);
});
