'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const menus = require('../../../src/handlers/menus/index');

async function executarMenuPPP(opcao = '', interfaceOptions = {}) {
  const enviados = [];
  const jid = 'ppp-menu-test@g.us';
  const sock = {
    sendMessage: async (_jid, payload) => {
      if (payload?.interactive) {
        const item = payload.interactive;
        enviados.push({
          tipo: 'interativo',
          message: {
            interactiveMessage: {
              header: { title: item.header.title, subtitle: item.header.subtitle },
              body: { text: item.body },
              footer: { text: item.footer },
              nativeFlowMessage: {
                buttons: item.nativeFlow.buttons.map(button => ({
                  buttonParamsJson: JSON.stringify({ id: button.id, display_text: button.text }),
                })),
              },
            },
          },
        });
      } else enviados.push({ tipo: 'texto', payload });
    },
    relayMessage: async (destino, message, options) => {
      enviados.push({ tipo: 'interativo', destino, message, options });
    },
  };
  const msg = { key: { remoteJid: jid }, message: {} };

  await menus.handleMenuPPP(sock, msg, jid, () => '#', opcao, interfaceOptions);

  assert.equal(enviados.length, 1, 'cada opção deve enviar apenas uma mensagem');
  assert.equal(enviados[0].tipo, 'interativo', 'PPP deve usar Native Flow sempre');
  return enviados[0].message.interactiveMessage;
}

test('/menuppp apresenta navegação interativa com as três secções', async () => {
  const interactive = await executarMenuPPP();

  assert.match(interactive.body.text, /CADASTRO E PERFIL/i);
  assert.match(interactive.body.text, /regppp/i);
  assert.match(interactive.body.text, /DESCOBRIR E MATCHES/i);
  assert.match(interactive.body.text, /RANKINGS E SEGURANÇA/i);
  assert.match(interactive.body.text, /tico-bot\.github\.io\/tico-bot-site\/ppp\.html/);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => JSON.parse(button.buttonParamsJson).id),
    ['tico:menuppp:1', 'tico:menuppp:2', 'tico:menuppp:3']
  );
});

test('/menuppp 1 apresenta cadastro pelo WhatsApp e mantém a opção do site', async () => {
  const interactive = await executarMenuPPP('1', { modoInterface: 'tradicional' });
  const body = interactive.body.text;

  assert.match(interactive.header.title, /PPP 1 — PERFIL/i);
  assert.match(body, /CADASTRO PELO WHATSAPP OU SITE/);
  assert.match(body, /privado do Tico/);
  assert.match(body, /regppp/);
  assert.match(body, /cancelarppp/);
  assert.match(body, /CADASTRAR \/ ADMINISTRAR PELO SITE/);
  assert.match(body, /https:\/\/tico-bot\.github\.io\/tico-bot-site\/ppp\.html/);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => JSON.parse(button.buttonParamsJson).id),
    ['tico:menuppp:back']
  );
});

test('/menuppp 2 abre descoberta e Matches com botão para voltar', async () => {
  const interactive = await executarMenuPPP('2');
  const body = interactive.body.text;

  assert.match(interactive.header.title, /PPP 2 — DESCOBERTA/i);
  for (const comando of [
    '#ppp', '#pegopensopasso', '#pego <ID>', '#penso <ID>', '#passo <ID>',
    '#verppp <ID>', '#mepegam', '#matchs', '#meuppp', '#vercontato <ID>',
  ]) assert.ok(body.includes(comando), 'o segundo submenu deve conter ' + comando);
  assert.match(body, /DESCOBRIR PERFIS/);
  assert.match(body, /Conheça um perfil por vez na tela exclusiva do PPP/);
  assert.match(body, /ABRIR A DESCOBERTA/);
  assert.match(body, /CARTÕES PUBLICADOS NOS GRUPOS/);
  assert.match(body, /https:\/\/tico-bot\.github\.io\/tico-bot-site\/ppp\.html/);
  assert.match(body, /MATCHES/);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => JSON.parse(button.buttonParamsJson).id),
    ['tico:menuppp:back']
  );
});

test('/menuppp 3 mostra rankings, denúncias e regras de segurança', async () => {
  const interactive = await executarMenuPPP('3');
  const body = interactive.body.text;

  assert.match(interactive.header.title, /PPP 3 — RANKINGS/i);
  for (const comando of ['#rankppp', '#rankpasso', '#rankpenso', '#denunciar <ID> <motivo>']) {
    assert.ok(body.includes(comando), 'o terceiro submenu deve conter ' + comando);
  }
  assert.match(body, /13–17: só perfis 13–17\. 18\+: só adultos/u);
  assert.match(body, /Orientação e contacto: apenas 18\+/u);
  assert.match(body, /Número oculto por padrão/u);
  assert.match(body, /Contacto exige Match e consentimento mútuo/u);
  assert.match(body, /idade é declarada; o Tico não a verifica/u);
});

test('/menuppp com opção inválida retorna ao índice interativo', async () => {
  const interactive = await executarMenuPPP('4');
  assert.match(interactive.body.text, /Opção inválida/i);
  assert.match(interactive.body.text, /CADASTRO E PERFIL/i);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => JSON.parse(button.buttonParamsJson).id),
    ['tico:menuppp:1', 'tico:menuppp:2', 'tico:menuppp:3']
  );
});
