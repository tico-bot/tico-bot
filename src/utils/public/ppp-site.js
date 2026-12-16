'use strict';

const { formatarCartaoTicoOrnamentado } = require('../mensagens');

const PPP_SITE_URL = 'https://tico-bot.github.io/tico-bot-site/ppp.html';

function mensagemCadastroPPP() {
  return formatarCartaoTicoOrnamentado('💘 CADASTRO PPP NO SITE', [
    'Seu perfil PPP agora é criado e administrado diretamente no site do Tico.',
    '',
    '*COMO ACESSAR*',
    '1. Entre na sua conta Tico.',
    '2. Abra a área PPP e conclua o cadastro.',
    '',
    '*ACESSAR O PPP*',
    PPP_SITE_URL,
  ]);
}

function mensagemDescobertaPPP() {
  return formatarCartaoTicoOrnamentado('🔎 DESCOBERTA PPP', [
    'A descoberta de perfis agora acontece na tela exclusiva do PPP no site.',
    '',
    '*COMO ACESSAR*',
    '1. Entre na sua conta Tico.',
    '2. Abra a área PPP e toque em Buscar perfis.',
    '',
    '*ACESSAR A DESCOBERTA*',
    PPP_SITE_URL,
  ]);
}

module.exports = { PPP_SITE_URL, mensagemCadastroPPP, mensagemDescobertaPPP };
