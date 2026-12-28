'use strict';

const { formatarCartaoTicoOrnamentado } = require('../mensagens');

const { SITE_URLS } = require('../../config/tico-site');
const PPP_SITE_URL = SITE_URLS.ppp;

function mensagemCadastroPPP() {
  return formatarCartaoTicoOrnamentado('💘 CADASTRO PPP', [
    'Você pode criar seu perfil directamente no privado do Tico ou continuar usando o site.',
    '',
    '*CADASTRO PELO WHATSAPP*',
    '1. Abra a conversa privada com o Tico.',
    '2. Envie *!regppp* e responda às perguntas.',
    '3. Para cancelar, envie *!cancelarppp*.',
    '',
    '*CADASTRO E EDIÇÃO PELO SITE*',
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
