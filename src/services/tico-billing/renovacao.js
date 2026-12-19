'use strict';

const PACKAGE_DISCOUNTS = Object.freeze({
  1: 0,
  2: 10,
  3: 15,
  4: 20,
  5: 25,
});

function getPackageDiscountPercent(months) {
  const duration = Number(months);
  if (!Number.isSafeInteger(duration) || duration < 1) {
    throw new TypeError('Duração inválida para calcular o desconto.');
  }
  return PACKAGE_DISCOUNTS[duration] ?? (duration >= 6 ? 30 : 0);
}

function parseRenewalDuration(value) {
  const token = String(value ?? '').trim().toLowerCase();
  if (!token) return { valid: true, months: 1, token: null };

  let months = null;
  let match = token.match(/^(\d+)d$/u);
  if (match) {
    const days = Number(match[1]);
    if (!Number.isSafeInteger(days) || days < 30 || days % 30 !== 0) {
      return { valid: false, reason: 'DIAS_INVALIDOS' };
    }
    months = days / 30;
  } else {
    match = token.match(/^(\d+)m$/u);
    if (match) {
      months = Number(match[1]);
    } else {
      match = token.match(/^(\d+)a$/u);
      if (match) months = Number(match[1]) * 12;
    }
  }

  if (!Number.isSafeInteger(months) || months < 1) {
    return { valid: false, reason: 'FORMATO_INVALIDO' };
  }
  return { valid: true, months, token };
}

function parseRenewalArguments(args = []) {
  let duration = null;
  let subscriptionId = null;
  for (const raw of args) {
    const value = String(raw || '').trim();
    if (!value) continue;
    const parsed = parseRenewalDuration(value);
    if (parsed.valid) {
      if (duration) return { valid: false, reason: 'DUPLICATE_DURATION' };
      duration = parsed;
      continue;
    }
    const isCommunityId = /^COM-[A-F0-9]{8}$/iu.test(value);
    const isGroupId = /^[^\s@]+@g\.us$/iu.test(value);
    if (!isCommunityId && !isGroupId) {
      return { valid: false, reason: parsed.reason };
    }
    if (subscriptionId) return { valid: false, reason: 'DUPLICATE_ID' };
    subscriptionId = value.toUpperCase().startsWith('COM-')
      ? value.toUpperCase()
      : value;
  }
  return {
    valid: true,
    months: duration?.months || 1,
    durationToken: duration?.token || null,
    subscriptionId,
  };
}

/**
 * Calcula o pacote em centavos. O desconto só começa em dois meses;
 * somente pacotes são arredondados para o múltiplo de 10 centavos mais próximo.
 */
function calculatePackagePrice(monthlyAmountCents, months) {
  const monthly = Number(monthlyAmountCents);
  const duration = Number(months);
  if (!Number.isSafeInteger(monthly) || monthly < 1 ||
      !Number.isSafeInteger(duration) || duration < 1) {
    throw new TypeError('Plano ou duração inválida para calcular o pacote.');
  }

  const baseAmountCents = monthly * duration;
  if (!Number.isSafeInteger(baseAmountCents)) {
    throw new RangeError('O valor total ultrapassa o limite permitido.');
  }

  const discountPercent = getPackageDiscountPercent(duration);
  if (duration === 1) {
    return {
      baseAmountCents,
      discountPercent: 0,
      discountAmountCents: 0,
      amountCents: monthly,
    };
  }

  const discountedNumerator = BigInt(baseAmountCents) * BigInt(100 - discountPercent);
  const roundedTenth = (discountedNumerator + 500n) / 1000n;
  const amountCents = Number(roundedTenth * 10n);
  if (!Number.isSafeInteger(amountCents) || amountCents < 1) {
    throw new RangeError('O valor final do pacote ultrapassa o limite permitido.');
  }

  return {
    baseAmountCents,
    discountPercent,
    discountAmountCents: baseAmountCents - amountCents,
    amountCents,
  };
}

// Mantém a interface usada por integrações anteriores, agora com a política aprovada.
function calculateRenewalPrice(monthlyAmountCents, months) {
  return calculatePackagePrice(monthlyAmountCents, months).amountCents;
}

module.exports = {
  PACKAGE_DISCOUNTS,
  getPackageDiscountPercent,
  parseRenewalDuration,
  parseRenewalArguments,
  calculatePackagePrice,
  calculateRenewalPrice,
};
