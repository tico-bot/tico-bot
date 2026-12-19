'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const empresa = require('../../../src/services/trabalho/empresa.service');
const repository = require('../../../src/repositories/trabalho');
const carteira = require('../../../src/utils/carteira');
const republicaEconomia = require('../../../src/handlers/republica/economia');
const { CONFIG_TICO_CLT } = require('../../../src/config/trabalho');

test('normaliza nomes empresariais sem diferenciar acentos ou capitalização', () => {
  assert.equal(empresa.normalizarNomeEmpresa('  Café   do Tico '), 'cafe do tico');
  assert.equal(empresa.normalizarNomeEmpresa('CAFÉ-DO-TICO'), 'cafe do tico');
});

test('a taxa de abertura é fixa e configurada no domínio Tico CLT', () => {
  assert.equal(CONFIG_TICO_CLT.empresa.taxaAbertura, 2500);
});

test('aportes e saques exigem quantias inteiras positivas', () => {
  assert.equal(empresa.validarValor(100), 100);
  assert.throws(() => empresa.validarValor(0), { code: 'VALOR_INVALIDO' });
  assert.throws(() => empresa.validarValor(-1), { code: 'VALOR_INVALIDO' });
  assert.throws(() => empresa.validarValor(2.5), { code: 'VALOR_INVALIDO' });
});

test('somente aliases identificados do proprietário administram o caixa', () => {
  const registro = {
    ownerAliases: ['5511999999999@s.whatsapp.net', '123456789012345@lid'],
  };

  assert.doesNotThrow(() => empresa.validarProprietario(registro, ['123456789012345@lid']));
  assert.throws(
    () => empresa.validarProprietario(registro, ['5521888888888@s.whatsapp.net']),
    { code: 'SEM_PERMISSAO_EMPRESA' },
  );
});

test('cria empresa, cobra a taxa e arrecada no Tesouro dentro da mesma transação', async t => {
  const chamadasDebito = [];
  let chamadaCriacao;
  let chamadaTesouro;
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };

  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(repository, 'buscarEmpresaDoProprietario', async () => null);
  t.mock.method(repository, 'buscarEmpresaPorNome', async () => null);
  t.mock.method(carteira, 'alterarGold', async (...args) => chamadasDebito.push(args));
  t.mock.method(repository, 'criarEmpresa', async (dados, options) => {
    chamadaCriacao = { dados, options };
    return { ...dados, _id: 'empresa-1' };
  });
  t.mock.method(republicaEconomia, 'arrecadar', async (...args) => {
    chamadaTesouro = args;
    return { arrecadado: 2500, duplicado: false };
  });

  const resultado = await empresa.criarEmpresa({
    idGrupo: '120363000000000000@g.us',
    ownerJid: '5511999999999@s.whatsapp.net',
    ownerAliases: ['123456789012345@lid'],
    nome: ' Café do Tico ',
  });

  assert.equal(resultado.empresa._id, 'empresa-1');
  assert.equal(resultado.taxaAbertura, 2500);
  assert.equal(chamadasDebito.length, 1);
  assert.equal(chamadasDebito[0][2], -2500);
  assert.equal(chamadasDebito[0][4].session, session);
  assert.equal(chamadaCriacao.options.session, session);
  assert.equal(chamadaCriacao.dados.nome, 'Café do Tico');
  assert.equal(chamadaCriacao.dados.nomeNormalizado, 'cafe do tico');
  assert.deepEqual(chamadaCriacao.dados.ownerAliases, [
    '5511999999999@s.whatsapp.net',
    '123456789012345@lid',
  ]);
  assert.equal(chamadaCriacao.dados.saldo, 0);
  assert.equal(chamadaTesouro[1], 2500);
  assert.equal(chamadaTesouro[5].session, session);
});

test('estorna a taxa e remove a empresa se a arrecadação falhar sem suporte a transações', async t => {
  const movimentos = [];
  let empresaRemovida = false;
  const session = {
    withTransaction: async () => {
      throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
    },
    endSession: async () => {},
  };

  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(repository, 'buscarEmpresaDoProprietario', async () => null);
  t.mock.method(repository, 'buscarEmpresaPorNome', async () => null);
  t.mock.method(carteira, 'alterarGold', async (...args) => movimentos.push(args));
  t.mock.method(repository, 'criarEmpresa', async dados => ({ ...dados, _id: 'empresa-falha' }));
  t.mock.method(repository, 'removerEmpresa', async () => { empresaRemovida = true; });
  t.mock.method(republicaEconomia, 'arrecadar', async () => {
    throw new Error('falha ao arrecadar');
  });

  await assert.rejects(
    () => empresa.criarEmpresa({
      idGrupo: '120363000000000000@g.us',
      ownerJid: '5511999999999@s.whatsapp.net',
      nome: 'Empresa em teste',
    }),
    /falha ao arrecadar/,
  );

  assert.equal(empresaRemovida, true);
  assert.deepEqual(movimentos.map(item => item[2]), [-2500, 2500]);
});

test('não permite que um proprietário abra uma segunda empresa no mesmo grupo', async t => {
  t.mock.method(repository, 'buscarEmpresaDoProprietario', async () => ({ _id: 'empresa-existente' }));
  let cobrou = false;
  t.mock.method(repository, 'buscarEmpresaPorNome', async () => null);
  t.mock.method(carteira, 'alterarGold', async () => { cobrou = true; });
  t.mock.method(repository, 'criarEmpresa', async () => { cobrou = true; });

  await assert.rejects(
    () => empresa.criarEmpresa({
      idGrupo: '120363000000000000@g.us',
      ownerJid: '5511999999999@s.whatsapp.net',
      nome: 'Outra empresa',
    }),
    { code: 'PROPRIETARIO_JA_TEM_EMPRESA' },
  );
  assert.equal(cobrou, false);
});
