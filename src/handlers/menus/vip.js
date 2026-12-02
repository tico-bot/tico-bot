'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

async function handleMenuVip(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '👑 *CENTRAL DO TICO VIP*',
    'Confira os benefícios, os limites de cada recurso e como contratar ou utilizar o plano.',
    '',
    '💎 *BENEFÍCIOS DO PLANO*',
    '  ▸ Inclui todos os recursos do Plano Básico.',
    '  ▸ Atendimento prioritário e configuração assistida.',
    '  ▸ Prioridade na fila de downloads do YouTube realizados no grupo.',
    '  ▸ Backup automático diário das configurações do grupo.',
    '  ▸ Restauração do backup mais recente, com cópia de segurança antes da alteração.',
    '',
    '▶️ *PRIORIDADE NO YOUTUBE*',
    'Os pedidos VIP podem passar à frente dos pedidos Básicos que ainda estão aguardando.',
    'Um download que já começou não é interrompido; após até 3 pedidos VIP seguidos, um pedido Básico recebe a vez.',
    'A prioridade organiza a fila do Tico; ela não aumenta a velocidade da conexão externa.',
    '',
    '💾 *BACKUP E RESTAURAÇÃO*',
    'O Tico cria uma cópia automática por dia e mantém até 5 cópias recentes por grupo.',
    'São guardadas as configurações do Tico, como prefixo, moderação, regras e boas-vindas. Mensagens, participantes e conversas não são incluídos.',
    '  ▸ ' + P + 'backupvip — cria imediatamente um backup manual das configurações atuais do grupo.',
    '  ▸ ' + P + 'restaurarvip — aplica o backup mais recente; antes, salva as configurações atuais como cópia de segurança.',
    'Use os comandos no próprio grupo. É necessário ser administrador e o grupo precisa ter Tico VIP ativo.',
    '',
    '🎧 *ATENDIMENTO PRIORITÁRIO*',
    'No privado do Tico, envie:',
    '  ▸ ' + P + 'suportevip <mensagem> — abre um chamado de atendimento prioritário. Escreva o problema depois do comando.',
    'O pedido é enviado ao responsável e permanece registrado até a conclusão. O benefício é válido para responsáveis por grupos VIP; só pode haver um chamado aberto por vez.',
    '',
    '💳 *PLANOS E CONTRATAÇÃO*',
    'O Tico VIP custa *R$ 6,99 por mês*, para cada grupo contratado.',
    '  ▸ ' + P + 'planos — comparar os planos e consultar as condições.',
    '  ▸ ' + P + 'pagamento vip — gerar uma solicitação de contratação no privado.',
    '  ▸ ' + P + 'paguei CODIGO — informar que o PIX foi realizado e enviar o pedido para conferência.',
    '  ▸ ' + P + 'statuspagamento CODIGO — acompanhar a análise do pagamento.',
    '  ▸ ' + P + 'minhamensalidade — consultar os grupos e os vencimentos vinculados à conta.',
    'A ativação só acontece depois da conferência manual do pagamento.',
    '',
    '🔐 *COMANDOS DO RESPONSÁVEL*',
    '  ▸ ' + P + 'vipchamados — consultar os chamados VIP em aberto.',
    '  ▸ ' + P + 'vipresolver CODIGO — concluir um chamado e avisar o cliente.',
    'Esses comandos funcionam somente no privado do responsável autorizado pelo Tico.',
    '',
    'Para ver todas as modalidades e condições, envie *' + P + 'planos*.',
  ].join('\n');

  await enviarMenu(sock, msg, jid, menu);
}

module.exports = { handleMenuVip };
