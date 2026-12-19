'use strict';

const TICO_VIP_COMUNIDADE = Object.freeze({
  code: 'community',
  name: 'Tico VIP Comunidade',
  recommended: true,
  amountCents: 1190,
  originalAmountCents: 1990,
  durationMonths: 1,
  maxGroups: 2,
  campaign: Object.freeze({
    code: 'christmas',
    label: 'Promoção especial de Natal',
    endsAt: null,
  }),
  inheritsPlan: 'support',
  benefits: Object.freeze([
    'early_updates',
    'priority_support',
    'assisted_configuration',
    'youtube_download_priority',
    'daily_group_backups',
    'backup_restore',
    'custom_bot_name',
    'custom_bot_photo',
    'dedicated_whatsapp_number',
    'scheduled_group_messages',
    'multi_group_subscription',
    'weekly_free_group_transfer',
  ]),
});

const TICO_VIP_COMUNIDADE_COMMANDS = Object.freeze({
  community: Object.freeze({
    overview: 'comunidade',
    groups: 'comgrupos',
    addGroup: 'comadd',
    removeGroup: 'comrem',
    limits: 'comlimites',
    panel: 'compainel',
    status: 'comstatus',
    support: 'comsuporte',
    registerNumber: 'comnumero',
  }),
  bot: Object.freeze({
    config: 'botconfig',
    name: 'botnome',
    photo: 'botfoto',
    reset: 'botreset',
  }),
  messages: Object.freeze({
    add: 'msgadd',
    list: 'msglista',
    view: 'msgver',
    edit: 'msgedit',
    cancel: 'msgcancel',
    pause: 'msgpausa',
    resume: 'msgretoma',
  }),
});

function calcularDescontoPercentual(
  precoOriginal = TICO_VIP_COMUNIDADE.originalAmountCents,
  precoPromocional = TICO_VIP_COMUNIDADE.amountCents,
) {
  const original = Number(precoOriginal);
  const promocional = Number(precoPromocional);
  if (!Number.isFinite(original) || !Number.isFinite(promocional) ||
      original <= 0 || promocional < 0 || promocional > original) {
    return null;
  }
  return Math.round(((original - promocional) / original) * 100);
}

module.exports = {
  TICO_VIP_COMUNIDADE,
  TICO_VIP_COMUNIDADE_COMMANDS,
  calcularDescontoPercentual,
};
