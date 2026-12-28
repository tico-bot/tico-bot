'use strict';

const { PLANS } = require('../../config/tico-billing-plans');
const { calculatePackagePrice } = require('./renovacao');

const PUBLIC_PLAN_IDS = Object.freeze(['basic', 'support', 'community']);
const PUBLIC_PACKAGE_MONTHS = Object.freeze([1, 2, 3, 6, 12]);

// A projeção é deliberadamente explícita: nunca serializa a configuração interna.
function getPublicCommercialCatalog() {
  return {
    schemaVersion: 1,
    currency: 'BRL',
    privateFree: true,
    plans: PUBLIC_PLAN_IDS.map(id => {
      const plan = PLANS[id];
      return {
        id,
        label: plan.label,
        amountCents: plan.amountCents,
        originalAmountCents: plan.originalAmountCents ?? null,
        maxGroups: plan.maxGroups,
        benefitDescriptions: [...plan.benefitDescriptions],
        benefitKeys: [...plan.benefitKeys],
        recommended: plan.recommended === true,
        campaignLabel: plan.campaignLabel ?? null,
        inheritsPlan: plan.inheritsPlan ?? null,
        packages: PUBLIC_PACKAGE_MONTHS.map(months => {
          const { amountCents, discountPercent, discountAmountCents } =
            calculatePackagePrice(plan.amountCents, months);
          return { months, amountCents, discountPercent, discountAmountCents };
        }),
      };
    }),
    transfer: { amountCents: PLANS.transfer.amountCents },
    payment: { confirmation: 'manual' },
  };
}

function serializePublicCommercialCatalog() {
  return JSON.stringify(getPublicCommercialCatalog(), null, 2) + '\n';
}

module.exports = { getPublicCommercialCatalog, serializePublicCommercialCatalog };
