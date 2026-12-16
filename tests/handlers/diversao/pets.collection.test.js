'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const pets = require('../../../src/handlers/diversao/pets');

test('persiste pets quando getCarteira devolve um objeto lean', async t => {
  const carteira = {
    _id: 'carteira-lean',
    gold: 250,
    pet: { petId: 'pet-ativo', name: 'Lula', type: 'lula' },
    pets: [
      { petId: 'pet-ativo', name: 'Lula', type: 'lula' },
      { petId: 'pet-novo', name: 'Rodney', type: 'rodney' },
    ],
  };
  let chamada;

  t.mock.method(CarteiraGrupo, 'updateOne', async (filtro, atualizacao) => {
    chamada = { filtro, atualizacao };
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });

  const resultado = await pets.persistirCarteiraPets(carteira);

  assert.equal(resultado, carteira);
  assert.deepEqual(chamada.filtro, { _id: 'carteira-lean' });
  assert.deepEqual(chamada.atualizacao, {
    $set: {
      pet: carteira.pet,
      pets: carteira.pets,
    },
  });
  assert.equal(chamada.atualizacao.$set.gold, undefined, 'não deve sobrescrever outros campos da carteira');
});

test('não tenta persistir uma carteira sem identificador', async t => {
  let chamada = false;
  t.mock.method(CarteiraGrupo, 'updateOne', async () => {
    chamada = true;
    return { matchedCount: 1 };
  });

  await assert.rejects(
    () => pets.persistirCarteiraPets({ pet: null, pets: [] }),
    /carteira sem identificador/i,
  );
  assert.equal(chamada, false);
});

test('avisa quando a carteira desaparece antes de persistir os pets', async t => {
  t.mock.method(CarteiraGrupo, 'updateOne', async () => ({
    acknowledged: true,
    matchedCount: 0,
    modifiedCount: 0,
  }));

  await assert.rejects(
    () => pets.persistirCarteiraPets({
      _id: 'carteira-removida',
      pet: null,
      pets: [],
    }),
    /carteira não encontrada/i,
  );
});
