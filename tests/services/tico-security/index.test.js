'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const security = require('../../../src/services/tico-security/index');

test('Tico Security expõe políticas independentes e preserva as fachadas antigas', () => {
  assert.strictEqual(security.antiFlood, require('../../../src/utils/anti-flood-policy'));
  assert.strictEqual(security.antiLink, require('../../../src/utils/anti-link-message'));
  assert.strictEqual(security.botAccess, require('../../../src/utils/bot-access-policy'));
  assert.strictEqual(security.authInput, require('../../../src/utils/auth-input'));
  assert.strictEqual(security.cors, require('../../../src/utils/cors'));
  assert.strictEqual(security.otp, require('../../../src/utils/otp'));
});
