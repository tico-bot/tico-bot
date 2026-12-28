'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');
const { PLANS } = require('../../config/tico-billing-plans');
const { formatMoney } = require('../financeiro/cobranca/utilidades');

async function handleMenuVip(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '👑 *TICO VIP*',
    '',
    '💎 *BENEFÍCIOS DO TICO VIP*',
    '  • VALOR: ' + formatMoney(PLANS.support.amountCents, { plainSpace: true }) + ' por mês, por grupo',
    ...PLANS.support.benefitDescriptions.map(text => '  • ' + text),
    '',
    '💾 *BACKUP & RESTAURAÇÃO*',
    '  ▸ ' + P + 'backupvip',
    '  ▸ ' + P + 'restaurarvip',
    '',
    '🎧 *ATENDIMENTO*',
    '  ▸ ' + P + 'suportevip <mensagem>',
    '',
    '💎 *TICO VIP COMUNIDADE*',
    ...PLANS.community.benefitDescriptions.map(text => '  • ' + text),
    '  • Acesso antecipado às novidades do Tico.',
    '  • Valor: ' + formatMoney(PLANS.community.amountCents) + ' por ' +
      PLANS.community.durationMonths + ' mês(es)',
    '  • ' + PLANS.community.campaignLabel,
    '',
    '🌐 *GERENCIAR COMUNIDADE*',
    '  ▸ ' + P + 'comunidade',
    '  ▸ ' + P + 'comgrupos',
    '  ▸ ' + P + 'comadd <ID> — dentro do grupo',
    '  ▸ ' + P + 'comrem <ID> <JID>',
    '  ▸ ' + P + 'comsuporte',
    '',
    '🤖 *PERSONALIZAÇÃO DO BOT*',
    '  ▸ ' + P + 'botconfig',
    '  ▸ ' + P + 'botnome <nome>',
    '  ▸ ' + P + 'botfoto — envie ou responda a uma foto',
    '',
    '🗓️ *MENSAGENS PROGRAMADAS*',
    '  ▸ ' + P + 'msgadd 08:00 Bom dia!',
    '  ▸ ' + P + 'msgadd seg,qua,sex 19:30 Aviso',
    '  ▸ ' + P + 'msglista',
    '  ▸ ' + P + 'msgver MSG-XXXXXXXX',
    '  ▸ ' + P + 'msgedit MSG-XXXXXXXX 08:00 Novo texto',
    '  ▸ ' + P + 'msgpausa MSG-XXXXXXXX',
    '  ▸ ' + P + 'msgretoma MSG-XXXXXXXX',
    '  ▸ ' + P + 'msgcancel MSG-XXXXXXXX',
    '',
    '💳 *PLANOS & PAGAMENTOS*',
    '  ▸ ' + P + 'planos',
    '  ▸ ' + P + 'pagamento vip',
    '  ▸ ' + P + 'pagamento comunidade',
    '  ▸ ' + P + 'renovar [duração] [ID_DA_ASSINATURA]',
    '  ▸ Renovação: 30d, 60d, 90d, 5m ou 1a',
    '  ▸ ' + P + 'paguei <CÓDIGO>',
    '  ▸ ' + P + 'statuspagamento <CÓDIGO>',
    '  ▸ ' + P + 'minhamensalidade',
    '',
    '🔐 *RESPONSÁVEL*',
    '  ▸ ' + P + 'vipchamados',
    '  ▸ ' + P + 'vipresolver <CÓDIGO>',
  ].join('\n');

  await enviarMenuComandos(sock, msg, jid, menu);
}

module.exports = { handleMenuVip };
