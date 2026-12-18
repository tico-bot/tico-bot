'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  selecionarAviso,
  processarAvisosTrabalho,
  iniciarAgendadorAvisosEmprego,
  pararAgendadorAvisosEmprego,
} = require('../../../src/handlers/diversao/empregoAvisos');

test('não agenda avisos de turno, liberação, tolerância ou demissão', () => {
  const inicio = new Date('2026-11-13T13:00:00.000Z');
  const minuto = 60_000;

  for (const decorrido of [30, 35, 40, 45, 60, 65, 69]) {
    assert.equal(
      selecionarAviso(inicio, inicio.getTime() + decorrido * minuto),
      null,
      'nenhum aviso deve ser criado após ' + decorrido + ' minutos',
    );
  }
});

test('o processamento automático não consulta nem envia mensagens', async () => {
  let envios = 0;
  const sock = {
    user: { id: 'bot@s.whatsapp.net' },
    async sendMessage() {
      envios += 1;
    },
  };

  assert.equal(await processarAvisosTrabalho(sock), 0);
  assert.equal(envios, 0);
});

test('o inicializador mantém compatibilidade sem criar um agendador', () => {
  const sock = {
    user: { id: 'bot@s.whatsapp.net' },
    async sendMessage() {},
  };

  assert.equal(iniciarAgendadorAvisosEmprego(sock), false);
  assert.equal(pararAgendadorAvisosEmprego(), false);
});
