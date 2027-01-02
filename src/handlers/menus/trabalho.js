'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');

async function handleMenuWork(sock, msg, jid, getPrefix) {
  const prefixo = obterPrefixo(jid, getPrefix);
  const menu = [
    '🏢 *EMPRESAS — TAXA DE ABERTURA: 2.500 PRATAS*',
    prefixo + 'empresa criar <nome>',
    prefixo + 'empresa',
    prefixo + 'empresa add <valor>',
    prefixo + 'empresa saque <valor>',
    prefixo + 'empresa equipe',
    prefixo + 'empresa propostas',
    prefixo + 'empresa extrato',
    prefixo + 'empresa 13',
    prefixo + 'empresa ferias',
    prefixo + 'empresa demitir @pessoa',
    prefixo + 'empresa ben',
    prefixo + 'empresa ben add @pessoa | categoria | valor',
    prefixo + 'empresa ben rm @pessoa | categoria',
    prefixo + 'empresa ben pagar @pessoa',
    '',
    '🏪 *EMPRESAS DO SISTEMA (FICTÍCIAS NO JOGO)*',
    prefixo + 'empregos',
    prefixo + 'candidatar <código da vaga>',
    'Seleção automática em cerca de 2 minutos; salário maior reduz a chance de aprovação.',
    'Marcas usadas como referências humorísticas; sem vínculo oficial.',
    '',
    '📨 *VAGAS E PROPOSTAS*',
    prefixo + 'vaga @pessoa | cargo | salário | mensagem',
    prefixo + 'vagas',
    prefixo + 'vaga sim',
    prefixo + 'vaga nao',
    '  • Responda à proposta para aceitar ou recusar.',
    prefixo + 'cargos',
    '',
    '🕒 *FUNCIONÁRIOS*',
    prefixo + 'contrato',
    prefixo + 'work',
    prefixo + 'folha',
    prefixo + 'ferias',
    prefixo + 'ferias pedir <dias>',
    prefixo + 'ben',
    prefixo + 'demissao',
    '',
    '📩 *RESPOSTAS*',
    'Responda à mensagem do pedido de férias com /empresa ferias sim ou /empresa ferias nao.',
    '',
    '',
    '🎒 *BOLSA TICO*',
    prefixo + 'bolsa solicitar',
    prefixo + 'bolsa status',
    '',
    prefixo + 'clt',
  ].join('\n');

  await enviarMenuComandos(sock, msg, jid, menu, 'CENTRAL TICO CLT');
}

module.exports = { handleMenuWork };
