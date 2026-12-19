'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LICENCA_MS, calcularBolsa, idadeTico } = require('../../../src/handlers/republica/social');
const Filho = require('../../../src/models/Filho');

const dependente = idade => ({ idade });

test('Bolsa Tico calcula o valor diário por composição familiar', () => {
  assert.equal(calcularBolsa([]), 200);
  assert.equal(calcularBolsa([dependente(0)]), 300);
  assert.equal(calcularBolsa([dependente(6)]), 300);
  assert.equal(calcularBolsa([dependente(7)]), 250);
  assert.equal(calcularBolsa([dependente(17)]), 250);
  assert.equal(calcularBolsa([dependente(18)]), 200);
  assert.equal(calcularBolsa(Array.from({ length: 8 }, () => dependente(2))), 600);
});

test('a idade dos filhos segue a escala temporal de três dias por ano', () => {
  const agora = Date.now();
  assert.equal(idadeTico(new Date(agora - 3 * 24 * 60 * 60 * 1000), agora), 1);
  assert.equal(idadeTico(new Date(agora - 6 * 24 * 60 * 60 * 1000), agora), 2);
  assert.equal(idadeTico(new Date(agora - 2 * 24 * 60 * 60 * 1000), agora), 0);

  const filho = new Filho({
    jidA: 'a@g.us', jidB: 'b@g.us', idGrupo: 'grupo@g.us',
    nome: 'Teste', sexo: 'menino', personalidade: 'curioso',
    nascidoEm: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
  });
  assert.equal(filho.idade, 1);
});

test('a licença de maternidade e paternidade dura exactamente 48 horas', () => {
  assert.equal(LICENCA_MS, 2 * 24 * 60 * 60 * 1000);
});


function modeloFalso(registros) {
  return {
    find: () => ({
      select() { return this; },
      lean: async () => registros,
    }),
  };
}

test('Bolsa Tico considera a folha CLT quando a República não regista rendimentos', async () => {
  const adulto = '5511999999999@s.whatsapp.net';
  const agora = new Date();
  const resultado = await require('../../../src/handlers/republica/social').rendaDiariaMedia(
    '120363000000000000@g.us',
    [adulto],
    7,
    {
      resolveIdentityAliases: async ids => ids,
      RepublicaRenda: modeloFalso([]),
      LancamentoEmpresa: modeloFalso([{
        beneficiarioJid: adulto,
        tipo: 'salario',
        valor: 700,
        salarioBruto: 700,
        createdAt: agora,
      }]),
      CarteiraGrupo: modeloFalso([]),
    },
  );

  assert.equal(resultado.total, 700);
  assert.equal(resultado.mediaDia, 100);
});

test('Bolsa Tico não duplica salário que já consta no histórico da República', async () => {
  const adulto = '5511999999999@s.whatsapp.net';
  const dia = require('../../../src/handlers/republica/economia').diaBrasilia();
  const resultado = await require('../../../src/handlers/republica/social').rendaDiariaMedia(
    '120363000000000000@g.us',
    [adulto],
    7,
    {
      resolveIdentityAliases: async ids => ids,
      RepublicaRenda: modeloFalso([{ usuarioId: adulto, dia, totalBruto: 500 }]),
      LancamentoEmpresa: modeloFalso([{
        beneficiarioJid: adulto,
        tipo: 'salario',
        valor: 500,
        salarioBruto: 500,
        createdAt: new Date(),
      }]),
      CarteiraGrupo: modeloFalso([]),
    },
  );

  assert.equal(resultado.total, 500);
  assert.equal(resultado.mediaDia, 500 / 7);
});

test('Bolsa Tico permite solicitar com o Modo República desligado', async () => {
  const adulto = '5511999999999@s.whatsapp.net';
  const familia = {
    titular: adulto,
    adultos: [adulto],
    dependentes: [],
    householdKey: adulto,
  };
  let cadastroPersistido = null;
  const ModeloBeneficio = {
    findOne: () => ({ lean: async () => null }),
    findOneAndUpdate: async (filtro, atualizacao, opcoes) => {
      cadastroPersistido = { filtro, atualizacao, opcoes };
      return { _id: 'bolsa-tico-1', ...filtro, ...atualizacao.$set };
    },
  };

  const resultado = await require('../../../src/handlers/republica/social').solicitarBolsa(
    '120363000000000000@g.us',
    adulto,
    {
      montarFamilia: async () => familia,
      getCarteira: async () => ({ gold: 0 }),
      ModeloBeneficio,
    },
  );

  assert.equal(resultado.ok, true);
  assert.equal(cadastroPersistido.filtro.householdKey, adulto);
  assert.equal(cadastroPersistido.atualizacao.$set.ativo, true);
});
