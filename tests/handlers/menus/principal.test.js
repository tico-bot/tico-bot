'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { _helpers } = require('../../../src/handlers/menus/principal');

test('o submenu Economia & Mercado inclui a Loja de Sementes', () => {
  const economia = _helpers.CATEGORIAS.find(categoria => categoria.id === 'economy');
  assert.ok(economia);
  assert.ok(economia.menus.some(menu =>
    menu.comando === 'lojasementes' && menu.titulo === '🌱 Loja de Sementes'
  ));
});
