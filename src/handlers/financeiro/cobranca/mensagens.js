'use strict';

const { TICO_VIP_COMUNIDADE } = require('../../../config/tico-vip-comunidade');

const { formatMoney } = require('./utilidades');

function sendText(sock, jid, text, msg) {
  return sock.sendMessage(jid, { text }, msg ? { quoted: msg } : undefined);
}

const ORNAMENTO_PAGAMENTO = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';

const SEPARADOR_PAGAMENTO = '┋━━━━━━━━━━━━━━━━━━━━';

function formatarTituloPagamento(titulo) {
  return String(titulo || '')
    .replace(/[*_]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleUpperCase('pt-BR');
}

/**
 * Formata cartões financeiros com cabeçalho compacto e secções simples.
 * Preserva códigos, valores, instruções e dados dos pedidos.
 */
function decorarMensagemPagamento(titulo, lines, { icon = '💳', subtitle = '' } = {}) {
  const content = Array.isArray(lines) ? lines : [String(lines ?? '')];
  const tituloLimpo = formatarTituloPagamento(titulo);
  const saida = [
    '┏━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┓',
    '┋✦ ' + icon + ' ' + tituloLimpo + ' ✦',
  ];
  const subtituloLimpo = formatarTituloPagamento(subtitle);
  if (subtituloLimpo) saida.push('┋   ' + subtituloLimpo);
  saida.push('┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛');

  function adicionarSeparador() {
    if (saida[saida.length - 1] !== SEPARADOR_PAGAMENTO) {
      saida.push(SEPARADOR_PAGAMENTO);
    }
  }

  for (const valor of content) {
    const linha = String(valor ?? '').replace(/\s+$/u, '').trim();
    if (!linha) {
      adicionarSeparador();
      continue;
    }
    if (/^(?:━|═|─|—){5,}$/u.test(linha)) {
      adicionarSeparador();
      continue;
    }

    const semAsteriscos = linha.replace(/^\*|\*$/gu, '').trim();
    if (/^[!#./,+][\p{L}\p{N}_-]+(?:\s|$)/u.test(semAsteriscos)) {
      saida.push('┋⟡ ' + semAsteriscos);
      continue;
    }

    const secao = linha.match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)?\s*\*([^*]{3,})\*$/u);
    const nomeSecao = secao?.[2].trim() || '';
    const letrasSecao = nomeSecao.replace(/[^\p{L}\p{N}]/gu, '');
    const codigoPedido = /^TK-[A-Z0-9]+$/iu.test(nomeSecao);
    const tituloEmCaixaAlta = letrasSecao.length >= 3 &&
      letrasSecao === letrasSecao.toLocaleUpperCase('pt-BR');
    if (secao && !codigoPedido && tituloEmCaixaAlta) {
      adicionarSeparador();
      const emoji = secao[1] ? secao[1] + ' ' : '';
      const nome = nomeSecao.replace(/\s+/gu, ' ').trim();
      saida.push('┋✦ ' + emoji + nome);
      continue;
    }
    if (/^(?:\d+[.)])\s/u.test(linha)) {
      saida.push('┋ ' + linha);
      continue;
    }
    if (/^(?:▸|•|●)\s*/u.test(linha)) {
      saida.push('┋• ' + linha.replace(/^(?:▸|•|●)\s*/u, ''));
      continue;
    }
    if (/^(?:✅|⚠️|❌|⏳|⌛|🔒|ℹ️|➡️|📎)/u.test(linha)) {
      saida.push('┋' + linha);
      continue;
    }
    saida.push('┋• ' + linha);
  }

  while (saida[saida.length - 1] === SEPARADOR_PAGAMENTO) saida.pop();
  saida.push('┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛');
  return saida.join('\n');
}

function billingCard(title, lines, icon = '💳', options = {}) {
  return decorarMensagemPagamento(title, lines, { ...options, icon });
}

function sendBillingCard(sock, jid, title, lines, msg, icon = '💳', options = {}) {
  return sendText(sock, jid, billingCard(title, lines, icon, options), msg);
}

function sendAdminBillingCard(sock, jid, title, lines, msg, icon = '💳') {
  return sendBillingCard(sock, jid, title, lines, msg, icon);
}

function buildIncludedVipNotice(lines) {
  return [
    '┏━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┓',
    '┋✦ 👑 ACESSO VIP ✦',
    '┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛',
    ...lines.map((line) => '┋' + String(line)),
    '┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛',
  ].join('\n');
}

function sendIncludedVipGroupNotice(sock, jid, msg, prefix, { paymentCancelled = false } = {}) {
  const lines = [
    '✅ Grupo incluído no Tico VIP permanente, sem mensalidade.',
    '✅ Acesso ativo, sem renovação ou vencimento.',
    paymentCancelled
      ? '✅ Cobrança pendente cancelada. Não abra outra solicitação.'
      : '✅ Não gere PIX nem abra outra solicitação.',
    '⚠️ PIX realizado ou cobrança em aberto? Consulte o responsável antes de pagar novamente.',
    'ℹ️ Benefícios e comandos: *' + prefix + 'menuvip*.',
  ];

  return sendText(sock, jid, buildIncludedVipNotice(lines), msg);
}

function plansResponse(prefix) {
  return [
    '┏━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┓',
    '┋✦ 💳 PLANOS DO TICO ✦',
    '┋   VALORES E CONTRATAÇÃO',
    '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛',
    '',
    '┋• Escolha o plano ideal para o seu grupo e aproveite os recursos do Tico!',
    '',
    '┋✦ 🚀 MAIS DE 600 COMANDOS',
    '┋• Jogos, figurinhas, downloads, relacionamentos, ferramentas administrativas, economia e muito mais.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 🟦 PLANO BÁSICO',
    '',
    '┋• VALOR: *R$ 4,99/mês por grupo.*',
    '',
    '┋• Acesso ao Tico e aos principais módulos e ferramentas.',
    '┋• Ideal para grupos que desejam aproveitar os recursos essenciais do bot.',
    '',
    '┋⟡ CONTRATAR: *' + prefix + 'pagamento basico*',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 👑 TICO VIP',
    '',
    '┋• VALOR: *R$ 6,99/mês por grupo.*',
    '',
    '┋• Inclui todos os benefícios do Plano Básico.',
    '┋• Recebe as atualizações do Tico primeiro.',
    '┋• Suporte prioritário e configuração assistida.',
    '┋• Prioridade na fila de downloads do YouTube.',
    '┋• Backup automático diário, com até 5 cópias recentes.',
    '┋• Restauração de backups com cópia de segurança prévia.',
    '',
    '┋• Atendimento prioritário pelo comando:',
    '┋⟡ ' + prefix + 'suportevip <mensagem>',
    '',
    '┋• Gerenciamento de backups:',
    '┋⟡ ' + prefix + 'backupvip',
    '┋⟡ ' + prefix + 'restaurarvip',
    '',
    '┋• Consulte todos os benefícios e limites: *' + prefix + 'menuvip*.',
    '',
    '┋⟡ CONTRATAR: *' + prefix + 'pagamento vip*',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 💎 TICO VIP COMUNIDADE',
    '┋🎄 PROMOÇÃO ESPECIAL DE NATAL',
    '',
    '┋• VALOR: *' + formatMoney(TICO_VIP_COMUNIDADE.amountCents) + '* (de ' + formatMoney(TICO_VIP_COMUNIDADE.originalAmountCents) + ').',
    '',
    '┋• Inclui todos os benefícios do Tico VIP tradicional.',
    '┋• Uma assinatura para até 2 grupos da mesma Comunidade do WhatsApp.',
    '┋• Uma transferência de grupo gratuita a cada 7 dias.',
    '┋• Número de WhatsApp dedicado, com nome e foto personalizados.',
    '┋• Mensagens automáticas programadas para os dias e horários escolhidos, com gerenciamento completo.',
    '',
    '┋• Consulte todos os benefícios e limites: *' + prefix + 'menuvip*.',
    '',
    '┋⟡ CONTRATAR: *' + prefix + 'pagamento comunidade*',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 🔁 TRANSFERÊNCIA DE GRUPO',
    '',
    '┋• VALOR NORMAL: *R$ 1,99 por transferência.*',
    '┋• Cobrança única, não mensal, para assinaturas tradicionais.',
    '┋• Transfere uma assinatura mensal ativa para outro grupo.',
    '┋• Benefício Tico VIP Comunidade: uma substituição de grupo gratuita a cada 7 dias, dentro da mesma Comunidade do WhatsApp.',
    '┋• O vencimento original da assinatura é mantido.',
    '',
    '┋⟡ SOLICITAR:',
    '┋⟡ ' + prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 📌 COMO CONTRATAR',
    '',
    '┋1. Escolha o Plano Básico, Tico VIP ou Tico VIP Comunidade.',
    '┋2. Envie o comando de contratação no privado.',
    '┋3. O Tico gera um código e envia a chave PIX.',
    '┋4. Realize o pagamento e envie *' + prefix + 'paguei CODIGO*.',
    '┋5. O responsável confere o pagamento e informa a aprovação.',
    '┋6. No Tico VIP Comunidade, a aprovação registra a assinatura. A instância dedicada só é iniciada depois que o número adquirido for cadastrado.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 🎁 DESCONTOS POR PAGAMENTO ANTECIPADO',
    '┋• 1 mês: sem desconto.',
    '┋• 2 meses: 10% de desconto.',
    '┋• 3 meses: 15% de desconto.',
    '┋• 4 meses: 20% de desconto.',
    '┋• 5 meses: 25% de desconto.',
    '┋• 6 meses ou mais: 30% de desconto.',
    '┋• Exemplo de contratação: *' + prefix + 'pagamento vip 2m*.',
    '┋• A mesma tabela vale para Básico, Tico VIP, Comunidade e renovações.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 📅 RENOVAÇÃO E CONSULTA',
    '',
    '┋• Renove qualquer plano com *' + prefix + 'renovar* — 1 mês (30 dias).',
    '┋• Escolha 2 meses: *' + prefix + 'renovar 60d* ou *' + prefix + 'renovar 2m*.',
    '┋• Escolha 3 meses: *' + prefix + 'renovar 90d* ou *' + prefix + 'renovar 3m*.',
    '┋• Também é possível renovar por 5 meses (*' + prefix + 'renovar 5m*) ou 1 ano (*' + prefix + 'renovar 1a*).',
    '┋• Desconto antecipado: 10% (2 meses), 15% (3), 20% (4), 25% (5) e 30% (6 ou mais).',
    '┋• Se possuir mais de uma assinatura, informe o ID após a duração. Exemplo: *' + prefix + 'renovar 2m ID_DA_ASSINATURA*.',
    '┋• Em dias, só são aceitos múltiplos de 30 (30d, 60d, 90d...).',
    '┋• Consulte seus grupos, planos e vencimentos:',
    '┋⟡ ' + prefix + 'minhamensalidade',
    '',
    '┋• Consulte o andamento de um pedido:',
    '┋⟡ ' + prefix + 'statuspagamento CODIGO',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ ⚠️ POLÍTICA DE ESTORNO',
    '',
    '┋• Após a realização do pagamento, não fazemos estornos nem devoluções de valores.',
    '',
    '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛',
  ].join('\n');
}

module.exports = {
  sendText,
  decorarMensagemPagamento,
  billingCard,
  sendBillingCard,
  sendAdminBillingCard,
  buildIncludedVipNotice,
  sendIncludedVipGroupNotice,
  plansResponse,
};
