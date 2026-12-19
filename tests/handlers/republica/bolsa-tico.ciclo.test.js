'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const social = require('../../../src/handlers/republica/social');
const republica = require('../../../src/handlers/republica');

test('o ciclo processa o Bolsa Tico mesmo sem grupos com Modo República activo', async t => {
  const gruposProcessados = [];
  const grupo = '120363000000000000@g.us';

  t.mock.method(social, 'listarGruposComBolsaAtiva', async () => [grupo]);
  t.mock.method(social, 'processarBolsaGrupo', async idGrupo => {
    gruposProcessados.push(idGrupo);
    return [];
  });
  t.mock.method(GrupoConfig, 'find', () => ({ lean: async () => [] }));

  await republica.processarCiclo({});

  assert.deepEqual(gruposProcessados, [grupo]);
});
