'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

async function handleMenuVip(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '╔══════════════════════╗',
    '       🔥 Tico 🔥',
    '╚══════════════════════╝',
    '',
    '👑 *CENTRAL DO TICO VIP*',
    'Tudo sobre benefícios, acesso e comandos do plano.',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
    '💎 *O QUE O VIP OFERECE*',
    '  ▸ Tudo o que já existe no Plano Básico.',
    '  ▸ Atendimento prioritário e configuração assistida.',
    '  ▸ Prioridade na fila de downloads do YouTube feitos no grupo.',
    '  ▸ Backup automático diário das configurações do grupo.',
    '  ▸ Restauração do backup mais recente, com cópia de segurança antes.',
    '',
    '▶️ *FILA PRIORITÁRIA DO YOUTUBE*',
    'Pedidos VIP podem passar à frente dos pedidos Básicos que ainda aguardam.',
    'O download que já começou não é interrompido; após até 3 pedidos VIP seguidos, um pedido Básico recebe a vez.',
    'A prioridade organiza a fila do Tico e não aumenta a velocidade da conexão externa.',
    '',
    '💾 *BACKUPS DO GRUPO*',
    'O Tico cria um backup por dia e conserva até 5 cópias recentes por grupo.',
    'São salvas configurações do Tico, como prefixo, moderação, regras e boas-vindas. Mensagens, participantes e conversas não fazem parte do backup.',
    '  ▸ ' + P + 'backupvip — cria imediatamente um backup manual das configurações atuais do grupo.',
    '  ▸ ' + P + 'restaurarvip — aplica o backup mais recente; antes, salva as configurações atuais como cópia de segurança.',
    'Use os dois comandos no grupo. É necessário ser administrador e o grupo precisa ter Tico VIP ativo.',
    '',
    '🎧 *SUPORTE PRIORITÁRIO*',
    'No privado do Tico, envie:',
    '  ▸ ' + P + 'suportevip <mensagem> — abre um chamado de atendimento prioritário; escreva o problema após o comando.',
    'O chamado é enviado ao responsável do Tico e fica registrado até ser concluído. Disponível ao responsável por um grupo VIP; só pode haver um chamado aberto por vez.',
    '',
    '💳 *ACESSO E CONTRATAÇÃO*',
    'Plano pago: *R$ 6,99 por mês* para cada grupo contratado.',
    '  ▸ ' + P + 'planos — consultar preços e condições.',
    '  ▸ ' + P + 'pagamento vip — solicitar o plano no privado.',
    '  ▸ ' + P + 'paguei CODIGO — informar que o PIX foi enviado.',
    '  ▸ ' + P + 'minhamensalidade — consultar plano e vencimento.',
    'A ativação de uma contratação ocorre após a conferência manual do pagamento.',
    '',
    '🔐 *COMANDOS INTERNOS DO RESPONSÁVEL*',
    '  ▸ ' + P + 'vipchamados — listar chamados em aberto.',
    '  ▸ ' + P + 'vipresolver CODIGO — concluir um chamado.',
    'Esses dois comandos funcionam somente no privado do responsável autorizado pelo Tico.',
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    'Dúvidas sobre contratação e regras? Consulte ' + P + 'planos.',
  ].join('\n');

  await enviarMenu(sock, msg, jid, menu);
}

module.exports = { handleMenuVip };
