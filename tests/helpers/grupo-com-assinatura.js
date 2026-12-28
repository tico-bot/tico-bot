'use strict';

const test = require('node:test');
const { Subscription } = require('../../src/models/billing/TicoBilling');
const { invalidateGroupAccessCache } = require('../../src/services/tico-group-access-policy');

// Os testes do roteador exercitam comandos disponíveis em grupos assinantes.
// A política de acesso possui testes próprios para os demais planos e falhas.
module.exports = function simularGrupoComAssinatura() {
  test.before(() => {
    invalidateGroupAccessCache();
    test.mock.method(Subscription, 'findOne', async () => ({
      status: 'active', plan: 'basic', expiresAt: new Date(Date.now() + 60_000),
    }));
  });
  test.after(() => {
    Subscription.findOne.mock.restore();
    invalidateGroupAccessCache();
  });
};
