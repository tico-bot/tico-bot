'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');

async function handleMenuVip(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '👑 *TICO VIP*',
    '',
    '💎 *BENEFÍCIOS*',
    '  • Todos os recursos do Plano Básico',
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
    '💳 *PLANOS & PAGAMENTOS*',
    '  • Tico VIP: R$ 6,99 por mês, por grupo',
    '  ▸ ' + P + 'planos',
    '  ▸ ' + P + 'pagamento vip',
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
