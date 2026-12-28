'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const apiRouter = require('../../src/routes/api');
const { PLANS } = require('../../src/config/tico-billing-plans');
const { calculatePackagePrice } = require('../../src/services/tico-billing/renovacao');
const {
  getPublicCommercialCatalog, serializePublicCommercialCatalog,
} = require('../../src/services/tico-billing/public-catalog');

test('catálogo expõe somente planos comerciais e campos permitidos', () => {
  const catalog = getPublicCommercialCatalog();
  assert.deepEqual(Object.keys(catalog), [
    'schemaVersion', 'currency', 'privateFree', 'plans', 'transfer', 'payment',
  ]);
  assert.equal(catalog.schemaVersion, 1);
  assert.equal(catalog.currency, 'BRL');
  assert.equal(catalog.privateFree, true);
  assert.deepEqual(catalog.payment, { confirmation: 'manual' });
  assert.deepEqual(catalog.transfer, { amountCents: 199 });
  assert.deepEqual(catalog.plans.map(plan => plan.id), ['basic', 'support', 'community']);
  assert.deepEqual(catalog.plans.map(plan => plan.amountCents), [499, 699, 1190]);
  assert.deepEqual(catalog.plans.map(plan => plan.originalAmountCents), [null, null, 1990]);
  for (const plan of catalog.plans) {
    assert.deepEqual(Object.keys(plan), [
      'id', 'label', 'amountCents', 'originalAmountCents', 'maxGroups',
      'benefitDescriptions', 'benefitKeys', 'recommended', 'campaignLabel', 'inheritsPlan', 'packages',
    ]);
    assert.deepEqual(plan.benefitDescriptions, PLANS[plan.id].benefitDescriptions);
    assert.deepEqual(plan.benefitKeys, PLANS[plan.id].benefitKeys);
    assert.equal(plan.maxGroups, PLANS[plan.id].maxGroups);
    assert.equal(plan.recommended, PLANS[plan.id].recommended === true);
    assert.deepEqual(plan.packages.map(pkg => pkg.months), [1, 2, 3, 6, 12]);
    for (const pkg of plan.packages) {
      const { baseAmountCents, ...pricing } = calculatePackagePrice(plan.amountCents, pkg.months);
      assert.deepEqual(pkg, { months: pkg.months, ...pricing });
      assert.equal(pkg.discountAmountCents, baseAmountCents - pkg.amountCents);
    }
  }
  const community = catalog.plans.find(plan => plan.id === 'community');
  assert.equal(community.inheritsPlan, 'support');
  assert.equal(catalog.plans.find(plan => plan.id === 'support').inheritsPlan, 'basic');
  assert.ok(community.benefitKeys.includes('priority_support'));
  assert.ok(community.benefitKeys.includes('daily_group_backups'));
  assert.ok(community.benefitKeys.includes('backup_restore'));
  const serialized = JSON.stringify(catalog);
  assert.doesNotMatch(serialized, /(?:ownerJid|inviteCode|PIX_KEY|@s\.whatsapp\.net|@g\.us|pixKey|adminKey|secret|orderKinds)/iu);
  catalog.plans[0].benefitDescriptions.push('alteração de cliente');
  assert.deepEqual(getPublicCommercialCatalog().plans[0].benefitDescriptions, PLANS.basic.benefitDescriptions);
});

test('GET público do catálogo usa a rota API real, sem credenciais nem mutações', async t => {
  const app = express();
  app.use('/api', apiRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/public/plans';
  const response = await fetch(url, { headers: { Origin: 'https://tico-bot.github.io' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://tico-bot.github.io');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
  assert.deepEqual(await response.json(), getPublicCommercialCatalog());
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await fetch(url, { method })).status, 404, method);
  }
});

test('exportador é determinístico e snapshot local do Site permanece sincronizado', t => {
  const root = path.resolve(__dirname, '../..');
  const script = path.join(root, 'src/scripts/export-commercial-plans.cjs');
  assert.equal(execFileSync(process.execPath, [script], { encoding: 'utf8' }),
    serializePublicCommercialCatalog());
  const sibling = path.resolve(root, '../../Web/Tico-Bot-Site/apps/website/assets/data/commercial-plans.json');
  if (fs.existsSync(sibling)) {
    assert.equal(fs.readFileSync(sibling, 'utf8').replace(/\r\n/g, '\n'),
      serializePublicCommercialCatalog());
  } else {
    t.diagnostic('Checkout do Site não adjacente: exportador validado de forma independente.');
  }
});
