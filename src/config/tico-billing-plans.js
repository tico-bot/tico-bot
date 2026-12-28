'use strict';

const { TICO_VIP_COMUNIDADE } = require('./tico-vip-comunidade');

// Catálogo comercial compartilhável, sem identidades administrativas ou chave Pix.
const PLANS = Object.freeze({
  basic: Object.freeze({
    label: 'Básico', amountCents: 499, monthly: true, maxGroups: 1,
    orderKinds: Object.freeze(['new', 'renewal']),
    benefitKeys: Object.freeze(['core_tools', 'social_features']),
    benefitDescriptions: Object.freeze([
      'Acesso ao Tico e aos principais módulos e ferramentas.',
      'Ideal para grupos que desejam aproveitar os recursos essenciais do bot.',
    ]),
  }),
  support: Object.freeze({
    label: 'Tico VIP', amountCents: 699, monthly: true, maxGroups: 1, inheritsPlan: 'basic',
    orderKinds: Object.freeze(['new', 'renewal']),
    benefitKeys: Object.freeze(['early_updates', 'priority_support', 'assisted_configuration', 'youtube_download_priority', 'daily_group_backups', 'backup_restore']),
    benefitDescriptions: Object.freeze([
      'Inclui todos os benefícios do Plano Básico.',
      'Recebe as atualizações do Tico primeiro.',
      'Suporte prioritário e configuração assistida.',
      'Prioridade na fila de downloads do YouTube.',
      'Backup automático diário, com até 5 cópias recentes das configurações do grupo.',
      'Restauração de backups com cópia de segurança prévia.',
    ]),
  }),
  community: Object.freeze({
    label: TICO_VIP_COMUNIDADE.name,
    amountCents: TICO_VIP_COMUNIDADE.amountCents,
    originalAmountCents: TICO_VIP_COMUNIDADE.originalAmountCents,
    durationMonths: TICO_VIP_COMUNIDADE.durationMonths,
    campaign: TICO_VIP_COMUNIDADE.campaign.code,
    campaignLabel: TICO_VIP_COMUNIDADE.campaign.label,
    monthly: true, recommended: TICO_VIP_COMUNIDADE.recommended,
    maxGroups: TICO_VIP_COMUNIDADE.maxGroups, inheritsPlan: TICO_VIP_COMUNIDADE.inheritsPlan,
    orderKinds: Object.freeze(['community']),
    benefitKeys: TICO_VIP_COMUNIDADE.benefits,
    benefitDescriptions: Object.freeze([
      'Inclui todos os benefícios do Tico VIP tradicional.',
      'Uma assinatura para até ' + TICO_VIP_COMUNIDADE.maxGroups + ' grupos da mesma Comunidade do WhatsApp.',
      'Uma transferência de grupo gratuita a cada 7 dias, dentro da mesma Comunidade do WhatsApp.',
      'Número de WhatsApp dedicado, com nome e foto personalizados.',
      'Mensagens automáticas programadas para os dias e horários escolhidos, com gerenciamento completo (diárias ou semanais).',
    ]),
  }),
  transfer: Object.freeze({ label: 'Transferência de grupo', amountCents: 199, monthly: false, orderKinds: Object.freeze(['transfer']) }),
});

function isAllowedBillingOrder(kind, plan) {
  return Object.hasOwn(PLANS, plan) && PLANS[plan].orderKinds.includes(kind);
}

module.exports = { PLANS, isAllowedBillingOrder };
