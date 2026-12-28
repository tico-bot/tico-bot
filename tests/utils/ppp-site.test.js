'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PPP_SITE_URL, mensagemCadastroPPP, mensagemDescobertaPPP } = require('../../src/utils/ppp-site');
const { formatarSaidaTico } = require('../../src/handlers/diversao/tico-ui');

test('mensagem de cadastro PPP oferece WhatsApp e mantém o site', () => {
  const message = mensagemCadastroPPP();
  assert.ok(message.startsWith('┏┉'));
  assert.match(message, /CADASTRO PPP/);
  assert.match(message, /CADASTRO PELO WHATSAPP/);
  assert.match(message, /!regppp/);
  assert.match(message, /!cancelarppp/);
  assert.match(message, /CADASTRO E EDIÇÃO PELO SITE/);
  assert.ok(message.includes(PPP_SITE_URL));
  const formatted = formatarSaidaTico(message);
  assert.equal(formatted.split('\n').slice(3, -1).join('\n'), message.split('\n').slice(3, -1).join('\n'));
  assert.ok(formatted.includes(PPP_SITE_URL));
  assert.equal(formatarSaidaTico(formatted), formatted);
});

test('mensagem de descoberta PPP segue o mesmo cartão visual do Tico', () => {
  const message = mensagemDescobertaPPP();
  assert.ok(message.startsWith('┏┉'));
  assert.match(message, /DESCOBERTA PPP/);
  assert.match(message, /Buscar perfis/);
  assert.ok(message.includes(PPP_SITE_URL));
  const formatted = formatarSaidaTico(message);
  assert.equal(formatted.split('\n').slice(3, -1).join('\n'), message.split('\n').slice(3, -1).join('\n'));
  assert.ok(formatted.includes(PPP_SITE_URL));
  assert.equal(formatarSaidaTico(formatted), formatted);
});
