'use strict';

const { TICO_VIP_COMUNIDADE } = require('../../../config/tico-vip-comunidade');

const ADMIN_PHONE = '5565993354137';

const ADMIN_JID = ADMIN_PHONE + '@s.whatsapp.net';

// Chave Pix aleatória usada exclusivamente para recebimentos.
const PIX_RANDOM_KEY = '0b885308-773f-4c89-aa86-e0269f6a3575';

const PIX_KEY_DISPLAY = PIX_RANDOM_KEY;

const INVITE_INTENT_TTL_MS = 48 * 60 * 60 * 1000;

const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

const PLANS = Object.freeze({
  basic: { label: 'Básico', amountCents: 499, monthly: true },
  support: { label: 'Tico VIP', amountCents: 699, monthly: true },
  community: {
    label: TICO_VIP_COMUNIDADE.name,
    amountCents: TICO_VIP_COMUNIDADE.amountCents,
    originalAmountCents: TICO_VIP_COMUNIDADE.originalAmountCents,
    durationMonths: TICO_VIP_COMUNIDADE.durationMonths,
    campaign: TICO_VIP_COMUNIDADE.campaign.code,
    monthly: true,
    recommended: true,
  },
  transfer: { label: 'Transferência de grupo', amountCents: 199, monthly: false },
});

const ADMIN_COMMANDS = new Set(['pagamentos', 'confirmarpagamento', 'recusarpagamento', 'mensalidades', 'consultarpagamento', 'vipchamados', 'vipresolver', 'vipnovidade']);

const USER_COMMANDS = new Set(['planos', 'pagamento', 'renovar', 'paguei', 'statuspagamento', 'minhamensalidade', 'transferirgrupo', 'cancelarpagamento', 'suportevip']);

module.exports = {
  ADMIN_PHONE,
  ADMIN_JID,
  PIX_RANDOM_KEY,
  PIX_KEY_DISPLAY,
  INVITE_INTENT_TTL_MS,
  REMINDER_WINDOW_MS,
  PLANS,
  ADMIN_COMMANDS,
  USER_COMMANDS,
};
