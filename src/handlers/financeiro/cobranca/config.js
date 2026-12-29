'use strict';

const { PLANS } = require('../../../config/tico-billing-plans');

const ADMIN_PHONE = '5565993354137';

const ADMIN_JID = ADMIN_PHONE + '@s.whatsapp.net';

// Chave Pix aleatória usada exclusivamente para recebimentos.
const PIX_RANDOM_KEY = '0b885308-773f-4c89-aa86-e0269f6a3575';

const PIX_KEY_DISPLAY = PIX_RANDOM_KEY;

const INVITE_INTENT_TTL_MS = 48 * 60 * 60 * 1000;

const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

const ADMIN_COMMANDS = new Set(['pagamentos', 'confirmarpagamento', 'retomarativacao', 'recusarpagamento', 'mensalidades', 'consultarpagamento', 'vipchamados', 'vipresolver', 'vipnovidade']);

const SUPPORT_COMMANDS = new Set(['suportevip', 'bug', 'suporte', 'sugerir', 'sugestao', 'avaliar', 'avaliacao', 'meuschamados', 'chamado', 'protocolo', 'responderchamado', 'privacidade']);
const USER_COMMANDS = new Set(['planos', 'pagamento', 'renovar', 'paguei', 'statuspagamento', 'minhamensalidade', 'transferirgrupo', 'cancelarpagamento', ...SUPPORT_COMMANDS]);

module.exports = {
  ADMIN_PHONE,
  ADMIN_JID,
  PIX_RANDOM_KEY,
  PIX_KEY_DISPLAY,
  INVITE_INTENT_TTL_MS,
  REMINDER_WINDOW_MS,
  PLANS,
  ADMIN_COMMANDS,
  USER_COMMANDS, SUPPORT_COMMANDS,
};
