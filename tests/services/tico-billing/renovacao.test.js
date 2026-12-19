'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  parseRenewalDuration,
  parseRenewalArguments,
  calculateRenewalPrice,
  calculatePackagePrice,
  getPackageDiscountPercent,
} = require('../../../src/services/tico-billing/renovacao');

test('aceita durações padrão, por dias, meses e ano', () => {
  assert.equal(parseRenewalDuration().months, 1);
  assert.equal(parseRenewalDuration('30d').months, 1);
  assert.equal(parseRenewalDuration('60d').months, 2);
  assert.equal(parseRenewalDuration('90d').months, 3);
  assert.equal(parseRenewalDuration('2m').months, 2);
  assert.equal(parseRenewalDuration('5m').months, 5);
  assert.equal(parseRenewalDuration('1a').months, 12);
});

test('recusa dias que não representem meses inteiros', () => {
  for (const value of ['1d', '29d', '31d', '36d', '45d', '0d', 'abc', '2,5m']) {
    assert.equal(parseRenewalDuration(value).valid, false, value);
  }
});

test('aceita o ID da assinatura antes ou depois da duração', () => {
  assert.deepEqual(parseRenewalArguments(['2m', 'COM-AB12CD34']), {
    valid: true, months: 2, durationToken: '2m', subscriptionId: 'COM-AB12CD34',
  });
  assert.deepEqual(parseRenewalArguments(['120363000000000001@g.us', '60d']), {
    valid: true, months: 2, durationToken: '60d', subscriptionId: '120363000000000001@g.us',
  });
  assert.deepEqual(parseRenewalArguments(['COM-AB12CD34']), {
    valid: true, months: 1, durationToken: null, subscriptionId: 'COM-AB12CD34',
  });
});

test('recusa duração ou identificador duplicado e argumentos desconhecidos', () => {
  assert.equal(parseRenewalArguments(['2m', '3m']).valid, false);
  assert.equal(parseRenewalArguments(['COM-AB12CD34', 'COM-CD34EF56']).valid, false);
  assert.equal(parseRenewalArguments(['plano-inexistente']).valid, false);
});

test('preços totais dos três planos respeitam cada faixa e arredondam somente pacotes', () => {
  const durations = [1, 2, 3, 4, 5, 6, 12];
  const expected = {
    basic: [499, 900, 1270, 1600, 1870, 2100, 4190],
    vip: [699, 1260, 1780, 2240, 2620, 2940, 5870],
    community: [1190, 2140, 3030, 3810, 4460, 5000, 10000],
  };
  const monthly = { basic: 499, vip: 699, community: 1190 };
  for (const [plan, amount] of Object.entries(monthly)) {
    assert.deepEqual(
      durations.map(months => calculateRenewalPrice(amount, months)),
      expected[plan],
    );
  }
});

test('aplica os descontos progressivos aprovados e mantém o preço de um mês intacto', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 12].map(getPackageDiscountPercent), [0, 10, 15, 20, 25, 30, 30]);
  assert.deepEqual(calculatePackagePrice(499, 1), {
    baseAmountCents: 499, discountPercent: 0, discountAmountCents: 0, amountCents: 499,
  });
  assert.equal(calculateRenewalPrice(499, 2), 900);
  assert.equal(calculateRenewalPrice(699, 2), 1260);
  assert.equal(calculateRenewalPrice(1190, 2), 2140);
  assert.equal(calculateRenewalPrice(499, 3), 1270);
  assert.equal(calculateRenewalPrice(699, 3), 1780);
  assert.equal(calculateRenewalPrice(1190, 3), 3030);
  assert.equal(calculateRenewalPrice(1190, 12), 10000);
  assert.deepEqual(calculatePackagePrice(699, 2), {
    baseAmountCents: 1398, discountPercent: 10, discountAmountCents: 138, amountCents: 1260,
  });
  assert.throws(() => calculateRenewalPrice(0, 1), /inválida/);
});
