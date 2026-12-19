'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  montarLinhasTurnoEmAndamento,
  montarLinhasJustaCausa,
} = require('../../../src/handlers/trabalho/jornada');

test('detalha o bloqueio de ponto com contrato, último registro e tempo restante', () => {
  const linhas = montarLinhasTurnoEmAndamento({
    code: 'TURNO_EM_ANDAMENTO',
    detalhes: {
      empresaNome: 'Tico Serviços',
      cargo: 'Atendente',
      turnosConcluidos: 2,
      ultimoTrabalho: new Date('2026-12-18T13:00:00.000Z'),
      intervaloTurnosMs: 40 * 60_000,
      tempoComercialMs: 20 * 60_000,
      tempoRestanteMs: 20 * 60_000,
    },
  });

  assert.ok(linhas.includes('⏳ Seu intervalo entre turnos ainda não terminou.'));
  assert.ok(linhas.includes('🏢 Empresa: *Tico Serviços*'));
  assert.ok(linhas.includes('💼 Cargo: *Atendente*'));
  assert.ok(linhas.includes('📋 Turnos concluídos neste contrato: *2*'));
  assert.ok(linhas.some(linha => linha.includes('Último ponto registrado:') && linha.includes('18/12/2026') && linha.includes('10:00')));
  assert.ok(linhas.includes('⏱️ Intervalo obrigatório: *40min* de tempo comercial.'));
  assert.ok(linhas.includes('✅ Tempo já cumprido: *20min*.'));
  assert.ok(linhas.includes('⌛ Tempo restante: *20min*.'));
  assert.ok(linhas.includes('🗓️ Horário contabilizado: *08:00 às 23:00 (Brasília).*'));
  assert.ok(linhas.some(linha => linha.includes('fora desse horário') && linha.includes('pausada')));
});

test('detalha justa causa por atraso com a regra aplicada e os dados do contrato', () => {
  const linhas = montarLinhasJustaCausa({
    code: 'JUSTA_CAUSA_ATRASO',
    detalhes: {
      empresaNome: 'Tico Serviços',
      cargo: 'Atendente',
      turnosConcluidos: 2,
      ultimoTrabalho: new Date('2026-12-18T13:00:00.000Z'),
      encerradoEm: new Date('2026-12-18T14:20:00.000Z'),
      tempoComercialMs: 80 * 60_000,
      intervaloTurnosMs: 40 * 60_000,
      atrasoMs: 40 * 60_000,
      toleranciaMs: 30 * 60_000,
      reservaSalarioLiberada: true,
    },
  });

  assert.ok(linhas.includes('⛔ *CONTRATO ENCERRADO POR JUSTA CAUSA*'));
  assert.ok(linhas.includes('🏢 Empresa: *Tico Serviços*'));
  assert.ok(linhas.includes('💼 Cargo: *Atendente*'));
  assert.ok(linhas.includes('📋 Turnos concluídos no contrato: *2*'));
  assert.ok(linhas.includes('⏱️ Tempo comercial desde o último ponto: *1h 20min*.'));
  assert.ok(linhas.includes('📋 Intervalo obrigatório entre turnos: *40min*.'));
  assert.ok(linhas.includes('⌛ Tolerância de atraso: *30min*.'));
  assert.ok(linhas.includes('📉 Atraso contabilizado: *40min*.'));
  assert.ok(linhas.includes('🗓️ Jornada considerada: *08:00 às 23:00 (Brasília).*'));
  assert.ok(linhas.includes('🚫 Este registro não gerou pagamento de turno.'));
  assert.ok(linhas.includes('💰 A reserva salarial do contrato foi liberada para a empresa.'));
});
