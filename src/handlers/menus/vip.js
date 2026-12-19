'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');
const { TICO_VIP_COMUNIDADE } = require('../../config/tico-vip-comunidade');

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

async function handleMenuVip(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '👑 *TICO VIP*',
    '',
    '💎 *BENEFÍCIOS DO TICO VIP*',
    '  • VALOR: R$ 6,99 por mês, por grupo',
    '  • Todos os recursos do Plano Básico',
    '  • Receba as novidades e atualizações do Tico primeiro',
    '  • Atendimento prioritário e configuração assistida',
    '  • Prioridade na fila de downloads do YouTube',
    '  • Backup automático diário das configurações do grupo',
    '  • Restauração do backup mais recente',
    '',
    '💾 *BACKUP & RESTAURAÇÃO*',
    '  ▸ ' + P + 'backupvip',
    '  ▸ ' + P + 'restaurarvip',
    '',
    '🎧 *ATENDIMENTO*',
    '  ▸ ' + P + 'suportevip <mensagem>',
    '',
    '💎 *TICO VIP COMUNIDADE*',
    '  • Uma assinatura para até 2 grupos da mesma Comunidade do WhatsApp',
    '  • Número próprio, com nome e foto personalizados',
    '  • Mensagens programadas, diárias ou semanais',
    '  • Uma transferência de grupo gratuita a cada 7 dias, dentro da mesma Comunidade do WhatsApp',
    '  • Todos os benefícios do Tico VIP tradicional, com acesso antecipado às novidades',
    '  • Valor: ' + formatMoney(TICO_VIP_COMUNIDADE.amountCents) + ' por ' +
      TICO_VIP_COMUNIDADE.durationMonths + ' mês(es)',
    '  • ' + TICO_VIP_COMUNIDADE.campaign.label,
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
