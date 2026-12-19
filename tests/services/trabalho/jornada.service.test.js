'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarDataNoFuso } = require('../../../src/utils/config/tempo');
const jornada = require('../../../src/services/trabalho/jornada.service');
const { CONFIG_TICO_CLT } = require('../../../src/config/trabalho');

const minuto = 60_000;

test('a jornada considera o horário comercial configurado no fuso de Brasília', () => {
  const abertura = criarDataNoFuso(2026, 12, 18, 8, 0);
  const antesAbertura = new Date(abertura.getTime() - minuto);
  const encerramento = criarDataNoFuso(2026, 12, 18, 23, 0);

  assert.equal(jornada.dentroDoHorario(abertura), true);
  assert.equal(jornada.dentroDoHorario(antesAbertura), false);
  assert.equal(jornada.dentroDoHorario(encerramento), false);
});

test('tempo noturno não acumula horas de atraso entre turnos', () => {
  const inicio = criarDataNoFuso(2026, 12, 18, 22, 30);
  const fim = criarDataNoFuso(2026, 12, 19, 8, 30);

  assert.equal(jornada.calcularTempoForaHorario(inicio, fim), 9 * 60 * minuto);
  assert.equal(jornada.calcularTempoComercial(inicio, fim), 60 * minuto);
});

test('o retorno de férias calcula quarenta minutos comerciais mesmo no início do expediente', () => {
  const retorno = criarDataNoFuso(2026, 12, 18, 8, 10);
  const ultimoTrabalho = jornada.retrocederTempoComercial(retorno, 40 * minuto);

  assert.equal(jornada.calcularTempoComercial(ultimoTrabalho, retorno), 40 * minuto);
  assert.equal(jornada.dentroDoHorario(retorno), true);
});

test('o retorno de férias calcula o intervalo em horário comercial normal', () => {
  const retorno = criarDataNoFuso(2026, 12, 18, 15, 0);
  const ultimoTrabalho = jornada.retrocederTempoComercial(retorno, 40 * minuto);

  assert.equal(jornada.calcularTempoComercial(ultimoTrabalho, retorno), 40 * minuto);
});

test('o atraso é proporcional ao salário por turno e limitado à tolerância', () => {
  assert.equal(jornada.calcularAtraso(800, 0), 0);
  assert.equal(jornada.calcularAtraso(800, 10 * minuto), 200);
  assert.equal(jornada.calcularAtraso(800, 20 * minuto), 400);
  assert.equal(jornada.calcularAtraso(800, 30 * minuto), 600);
  assert.equal(jornada.calcularAtraso(800, 45 * minuto), 600);
});

test('as regras do novo domínio preservam o intervalo e a tolerância atuais', () => {
  assert.equal(CONFIG_TICO_CLT.jornada.intervaloTurnosMs, 40 * minuto);
  assert.equal(CONFIG_TICO_CLT.jornada.toleranciaMs, 30 * minuto);
  assert.equal(jornada.formatarDuracao(90 * minuto), '1h 30min');
});
