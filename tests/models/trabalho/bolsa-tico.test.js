'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const BolsaTico = require('../../../src/models/trabalho/BolsaTico');
const RepublicaBeneficio = require('../../../src/models/RepublicaBeneficio');

test('Bolsa Tico reutiliza o cadastro histórico e preserva a coleção existente', () => {
  assert.equal(BolsaTico, RepublicaBeneficio);
  assert.equal(BolsaTico.collection.name, 'republicabeneficios');
});
