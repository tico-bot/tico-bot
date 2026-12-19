'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  TICO_VIP_COMUNIDADE,
  TICO_VIP_COMUNIDADE_COMMANDS,
  calcularDescontoPercentual,
} = require('../../src/config/tico-vip-comunidade');

test('define o Tico VIP Comunidade como recomendado com preço, duração e cobertura aprovados', () => {
  assert.equal(TICO_VIP_COMUNIDADE.code, 'community');
  assert.equal(TICO_VIP_COMUNIDADE.recommended, true);
  assert.equal(TICO_VIP_COMUNIDADE.amountCents, 1190);
  assert.equal(TICO_VIP_COMUNIDADE.originalAmountCents, 1990);
  assert.equal(TICO_VIP_COMUNIDADE.durationMonths, 1);
  assert.equal(TICO_VIP_COMUNIDADE.maxGroups, 2);
  assert.equal(TICO_VIP_COMUNIDADE.campaign.code, 'christmas');
  assert.equal(TICO_VIP_COMUNIDADE.campaign.label, 'Promoção especial de Natal');
  assert.equal(TICO_VIP_COMUNIDADE.campaign.endsAt, null);
});

test('inclui todos os benefícios atuais do VIP e as novas vantagens da Comunidade', () => {
  for (const benefit of [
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
  ]) {
    assert.ok(TICO_VIP_COMUNIDADE.benefits.includes(benefit), benefit);
  }
});

test('registra a versão curta aprovada dos comandos exclusivos', () => {
  assert.deepEqual(TICO_VIP_COMUNIDADE_COMMANDS.community, {
    overview: 'comunidade',
    groups: 'comgrupos',
    addGroup: 'comadd',
    removeGroup: 'comrem',
    limits: 'comlimites',
    panel: 'compainel',
    status: 'comstatus',
    support: 'comsuporte',
    registerNumber: 'comnumero',
  });
  assert.equal(TICO_VIP_COMUNIDADE_COMMANDS.bot.config, 'botconfig');
  assert.equal(TICO_VIP_COMUNIDADE_COMMANDS.bot.name, 'botnome');
  assert.equal(TICO_VIP_COMUNIDADE_COMMANDS.bot.photo, 'botfoto');
  assert.equal(TICO_VIP_COMUNIDADE_COMMANDS.messages.add, 'msgadd');
  assert.equal(TICO_VIP_COMUNIDADE_COMMANDS.messages.resume, 'msgretoma');
});

test('calcula o desconto promocional aprovado e valida valores inválidos', () => {
  assert.equal(calcularDescontoPercentual(), 40);
  assert.equal(calcularDescontoPercentual(1000, 1200), null);
  assert.equal(calcularDescontoPercentual(1000, 800), 20);
  assert.equal(calcularDescontoPercentual(0, 0), null);
});
