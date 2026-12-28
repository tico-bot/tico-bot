'use strict';

const { addCalendarMonths } = require('../../services/tico-vip-comunidade/calendario-assinatura');

const {
  ADMIN_PHONE,
  ADMIN_JID,
  PIX_RANDOM_KEY,
  PIX_KEY_DISPLAY,
  PLANS,
  ADMIN_COMMANDS,
  USER_COMMANDS,
} = require('./cobranca/config');
const {
  formatMoney,
  getConfiguredPixKey,
  addOneCalendarMonth,
  formatMonthDuration,
  parseCommand,
  buildIdentity,
  isAuthorizedAdminSender,
  newRequestId,
  getOwnerQuery,
  planFromInput,
  paymentStatusLabel,
} = require('./cobranca/utilidades');
const {
  extractGroupInviteCode,
  parseGroupInviteExpiration,
  extractGroupInviteDetails,
  inviteResponse,
  handleInviteMessage,
} = require('./cobranca/convites');
const { decorarMensagemPagamento, plansResponse } = require('./cobranca/mensagens');
const { handlePanelAdminAction } = require('./cobranca/administracao');
const { handleBillingMessage } = require('./cobranca/comandos');
const { processCommunityBillingMaintenance, processBillingMaintenance } = require('./cobranca/manutencao');

module.exports = {
  ADMIN_PHONE, ADMIN_JID, PIX_RANDOM_KEY, PIX_KEY_DISPLAY, PLANS, ADMIN_COMMANDS, USER_COMMANDS,
  formatMoney, extractGroupInviteCode, extractGroupInviteDetails, parseGroupInviteExpiration,
  getConfiguredPixKey, addOneCalendarMonth, addCalendarMonths, formatMonthDuration, parseCommand, buildIdentity,
  isAuthorizedAdminSender, planFromInput, paymentStatusLabel,
  handleBillingMessage, processBillingMaintenance, processCommunityBillingMaintenance, handlePanelAdminAction,
  _helpers: { plansResponse, inviteResponse, decorarMensagemPagamento, getOwnerQuery, newRequestId, handleInviteMessage },
};
