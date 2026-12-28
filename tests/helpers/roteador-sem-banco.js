'use strict';
const test = require('node:test');
const Usuario = require('../../src/models/Usuario');
const LidMapping = require('../../src/models/LidMapping');
const { clearBotAccessCache } = require('../../src/services/tico-security/bot-access-policy');
function query(value) {
  return { select() { return this; }, lean: async () => value, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } };
}
module.exports = function simularPersistenciaRoteador() {
  const mocks = [];
  function stub(model, method, replacement) {
    mocks.push([model, method, model[method]]);
    model[method] = replacement;
  }
  test.before(() => {
    clearBotAccessCache();
    stub(Usuario, 'findOne', () => query(null));
    stub(Usuario, 'findOneAndUpdate', () => query(null));
    stub(Usuario, 'updateOne', async () => ({ acknowledged: true }));
    stub(LidMapping, 'find', () => query([]));
    stub(LidMapping, 'findOne', () => query(null));
  });
  test.after(() => {
    for (const [model, method, original] of mocks.reverse()) model[method] = original;
    clearBotAccessCache();
  });
};
