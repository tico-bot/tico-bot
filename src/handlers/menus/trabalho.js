'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');
const { formatarCabecalhoTrabalho } = require('../../utils/trabalho-format');

async function handleMenuWork(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = formatarCabecalhoTrabalho('CENTRAL DE TRABALHO') + [
    '📋 *CARREIRA & VAGAS*',
    '  ▸ ' + P + 'procuraremprego',
    '  ▸ ' + P + 'buscaemprego',
    '  ▸ ' + P + 'procuraremprego <número>',
    '  ▸ ' + P + 'escolheremprego <número>',
    '  ▸ ' + P + 'emprego',
    '  ▸ ' + P + 'meuemprego',
    '  ▸ ' + P + 'promocao',
    '  ▸ ' + P + 'promcao',
    '  ▸ ' + P + 'demitir',
    '  ▸ ' + P + 'pedirdemissao',
    '',
    '🧑‍💼 *EXPEDIENTE & PAGAMENTO*',
    '  ▸ ' + P + 'trabalhar',
    '  ▸ ' + P + 'work',
    '',
    '⚙️ *MENU*',
    '  ▸ ' + P + 'menuwork',
    '  ▸ ' + P + 'menuemprego',
  ].join('\n');

  await enviarMenuComandos(sock, msg, jid, menu);
}

module.exports = { handleMenuWork };
