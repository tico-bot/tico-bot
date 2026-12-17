'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ORCAMENTO_ATRIBUTOS,
  AFINIDADES,
  RARIDADES,
  HABITATS,
  CATALOGO_ESPECIES,
  validarCatalogo,
  obterEspeciePorId,
  obterEspeciePorNumero,
} = require('../../../src/config/tico-creatures/catalogo');

test('o catálogo inicial contém 12 espécies válidas', () => {
  const resultado = validarCatalogo();

  assert.equal(CATALOGO_ESPECIES.length, 12);
  assert.deepEqual(resultado, { valido: true, erros: [] });
});

test('cada espécie possui orçamento de 200 pontos e quatro atributos válidos', () => {
  for (const especie of CATALOGO_ESPECIES) {
    const stats = especie.baseStats;
    assert.equal(
      stats.vigor + stats.attack + stats.defense + stats.agility,
      ORCAMENTO_ATRIBUTOS,
      especie.name
    );

    for (const valor of Object.values(stats)) {
      assert.ok(Number.isInteger(valor));
      assert.ok(valor >= 30 && valor <= 75);
    }
  }
});

test('as seis afinidades têm duas espécies cada', () => {
  assert.equal(AFINIDADES.length, 6);

  for (const afinidade of AFINIDADES) {
    assert.equal(
      CATALOGO_ESPECIES.filter(especie => especie.affinity === afinidade).length,
      2,
      afinidade
    );
  }
});

test('a distribuição de raridades preserva a proposta 5/4/2/1', () => {
  const contagem = Object.fromEntries(
    RARIDADES.map(raridade => [
      raridade,
      CATALOGO_ESPECIES.filter(especie => especie.rarity === raridade).length,
    ])
  );

  assert.deepEqual(contagem, {
    Comum: 5,
    Incomum: 4,
    Raro: 2,
    Singular: 1,
  });
});

test('todos os habitats e habilidades-assinatura possuem referências válidas', () => {
  const habitatIds = new Set(HABITATS.map(habitat => habitat.habitatId));
  const abilityIds = new Set();

  for (const especie of CATALOGO_ESPECIES) {
    assert.ok(especie.habitatIds.length > 0);
    assert.ok(especie.habitatIds.every(id => habitatIds.has(id)));
    assert.ok(especie.signatureAbility.abilityId);
    assert.ok(!abilityIds.has(especie.signatureAbility.abilityId));
    abilityIds.add(especie.signatureAbility.abilityId);
  }
});

test('a consulta por ID e número não depende do nome apresentado', () => {
  assert.equal(obterEspeciePorId('tc_chama_cendril').name, 'Cendril');
  assert.equal(obterEspeciePorNumero(12).name, 'Geodino');
  assert.equal(obterEspeciePorId('tc_nao_existe'), null);
  assert.equal(obterEspeciePorNumero(999), null);
});

test('o catálogo é profundamente imutável', () => {
  assert.ok(Object.isFrozen(CATALOGO_ESPECIES));
  assert.ok(Object.isFrozen(CATALOGO_ESPECIES[0]));
  assert.ok(Object.isFrozen(CATALOGO_ESPECIES[0].baseStats));
  assert.ok(Object.isFrozen(CATALOGO_ESPECIES[0].habitatIds));
  assert.ok(Object.isFrozen(HABITATS[0]));
});

test('o validador detecta orçamento e IDs duplicados', () => {
  const especies = CATALOGO_ESPECIES.map(especie => ({
    ...especie,
    baseStats: { ...especie.baseStats },
    habitatIds: [...especie.habitatIds],
    signatureAbility: { ...especie.signatureAbility },
  }));

  especies[1].speciesId = especies[0].speciesId;
  especies[2].baseStats.attack += 1;

  const resultado = validarCatalogo(especies);
  assert.equal(resultado.valido, false);
  assert.ok(resultado.erros.some(erro => erro.includes('speciesId duplicado')));
  assert.ok(resultado.erros.some(erro => erro.includes('Orçamento de atributos diferente de 200')));
});
