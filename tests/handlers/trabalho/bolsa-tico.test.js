'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarHandlerBolsaTico } = require('../../../src/handlers/trabalho/bolsa-tico');

const idGrupo = '120363000000000000@g.us';
const autor = { jid: '5511999999999@s.whatsapp.net', aliases: ['5511999999999@s.whatsapp.net'] };

function criarAmbiente(service) {
  const respostas = [];
  const handler = criarHandlerBolsaTico({
    service,
    resolverAutor: async () => autor,
    responder: async (...args) => {
      respostas.push(args);
      return true;
    },
  });
  return { handler, respostas };
}

test('/bolsa solicitar regista pedido sem consultar o estado do Modo República', async () => {
  const chamadas = [];
  const ambiente = criarAmbiente({
    solicitar: async (...args) => {
      chamadas.push(args);
      return { ok: true };
    },
  });

  await ambiente.handler({}, {}, idGrupo, '/bolsa solicitar');

  assert.deepEqual(chamadas, [[idGrupo, autor.jid]]);
  assert.match(ambiente.respostas[0][3], /Solicitação do Bolsa Tico registada/);
});

test('/bolsa status mostra o valor e a situação do benefício', async () => {
  const ambiente = criarAmbiente({
    obterStatus: async () => ({
      ok: true,
      beneficio: {
        ativo: true,
        motivoSuspensao: null,
        ultimoPagamentoDia: '2026-12-18',
        protecaoAte: null,
      },
      familia: { adultos: [autor.jid], dependentes: [] },
      valorDiarioPrevisto: 200,
    }),
  });

  await ambiente.handler({}, {}, idGrupo, '/bolsa status');

  assert.match(ambiente.respostas[0][3], /Bolsa Tico/);
  assert.ok(ambiente.respostas[0][4].some(linha => linha.includes('200 Pratas')));
});
