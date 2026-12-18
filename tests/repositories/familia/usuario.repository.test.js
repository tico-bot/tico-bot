'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarUsuarioFamiliaRepository,
} = require('../../../src/repositories/familia/usuario.repository');

const USUARIO = '5511999999991@s.whatsapp.net';

function criarQuery(resultado) {
  return {
    select() { return this; },
    lean() { return Promise.resolve(resultado); },
  };
}

function criarUsuarioModelFake({
  atualizado = null,
  atual = null,
} = {}) {
  const chamadas = {
    findOne: [],
    findOneAndUpdate: [],
  };

  return {
    chamadas,
    findOne(filtro) {
      chamadas.findOne.push(filtro);
      return criarQuery(atual);
    },
    findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamadas.findOneAndUpdate.push({ filtro, atualizacao, opcoes });
      return criarQuery(atualizado);
    },
  };
}

test('UsuarioFamiliaRepository reserva cooldown com filtro atómico e sem upsert', async () => {
  const agora = new Date('2026-12-18T16:00:00.000Z');
  const model = criarUsuarioModelFake({
    atualizado: { idWhatsApp: USUARIO, ultimaTentativaFilho: agora },
  });
  const repository = criarUsuarioFamiliaRepository({ Usuario: model });

  const resultado = await repository.reservarCooldownTentativaFilho({
    idUsuario: USUARIO,
    agora,
    cooldownMs: 20 * 60 * 1000,
  });

  assert.equal(resultado.reservado, true);
  assert.equal(resultado.ultimaTentativaFilho.getTime(), agora.getTime());

  const chamada = model.chamadas.findOneAndUpdate[0];
  assert.deepEqual(chamada.filtro, {
    idWhatsApp: USUARIO,
    $or: [
      { ultimaTentativaFilho: null },
      { ultimaTentativaFilho: { $lte: new Date(agora.getTime() - 20 * 60 * 1000) } },
    ],
  });
  assert.deepEqual(chamada.atualizacao, {
    $set: { ultimaTentativaFilho: agora },
  });
  assert.equal(chamada.opcoes.returnDocument, 'after');
  assert.equal(Object.hasOwn(chamada.opcoes, 'upsert'), false);
  assert.equal(model.chamadas.findOne.length, 0);
});

test('UsuarioFamiliaRepository consulta o último cooldown quando a reserva concorrente perde', async () => {
  const ultimaTentativa = new Date('2026-12-18T15:55:00.000Z');
  const model = criarUsuarioModelFake({
    atualizado: null,
    atual: { ultimaTentativaFilho: ultimaTentativa },
  });
  const repository = criarUsuarioFamiliaRepository({ Usuario: model });

  const resultado = await repository.reservarCooldownTentativaFilho({
    idUsuario: USUARIO,
    agora: new Date('2026-12-18T16:00:00.000Z'),
    cooldownMs: 20 * 60 * 1000,
  });

  assert.equal(resultado.reservado, false);
  assert.equal(resultado.ultimaTentativaFilho.getTime(), ultimaTentativa.getTime());
  assert.deepEqual(model.chamadas.findOne[0], { idWhatsApp: USUARIO });
  assert.equal(model.chamadas.findOneAndUpdate.length, 1);
});

test('UsuarioFamiliaRepository retorna null quando o usuário não tem registro', async () => {
  const model = criarUsuarioModelFake();
  const repository = criarUsuarioFamiliaRepository({ Usuario: model });

  assert.equal(await repository.obterUltimaTentativaFilho({ idUsuario: USUARIO }), null);
});

test('UsuarioFamiliaRepository valida ID, data e duração do cooldown', async () => {
  const model = criarUsuarioModelFake();
  const repository = criarUsuarioFamiliaRepository({ Usuario: model });

  await assert.rejects(
    repository.reservarCooldownTentativaFilho({
      idUsuario: 'id-inválido',
      agora: new Date(),
      cooldownMs: 1000,
    }),
    /idUsuario válido/u
  );

  await assert.rejects(
    repository.reservarCooldownTentativaFilho({
      idUsuario: USUARIO,
      agora: new Date('inválida'),
      cooldownMs: 1000,
    }),
    /data válida/u
  );

  await assert.rejects(
    repository.reservarCooldownTentativaFilho({
      idUsuario: USUARIO,
      agora: new Date(),
      cooldownMs: 0,
    }),
    /positiva/u
  );

  assert.equal(model.chamadas.findOneAndUpdate.length, 0);
});
