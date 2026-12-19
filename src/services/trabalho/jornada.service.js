'use strict';

const { obterMinutosDia, hojeStr, adicionarDiasDataLocal, criarDataNoFuso } = require('../../utils/config/tempo');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');

const { jornada } = CONFIG_TICO_CLT;

function normalizarInstante(valor, nome) {
  const instante = valor instanceof Date ? valor.getTime() : new Date(valor).getTime();
  if (!Number.isFinite(instante)) throw new TypeError(nome + ' precisa ser uma data válida.');
  return instante;
}

function dentroDoHorario(data = new Date()) {
  const minutos = obterMinutosDia(data);
  return minutos >= jornada.inicioMinutos && minutos < jornada.fimMinutos;
}

function calcularSobreposicao(inicioA, fimA, inicioB, fimB) {
  return Math.max(0, Math.min(fimA, fimB) - Math.max(inicioA, inicioB));
}

/**
 * Calcula o tempo fechado entre dois instantes sem contar o período
 * noturno (23:00–08:00). Usa o calendário e fuso centralizados do Tico.
 */
function calcularTempoForaHorario(inicio, fim = new Date()) {
  const inicioMs = normalizarInstante(inicio, 'início');
  const fimMs = normalizarInstante(fim, 'fim');
  if (fimMs <= inicioMs) return 0;

  const primeiroDia = adicionarDiasDataLocal(hojeStr(new Date(inicioMs)), -1);
  const ultimoDia = hojeStr(new Date(fimMs));
  let dia = primeiroDia;
  let fechado = 0;

  while (dia <= ultimoDia) {
    const [ano, mes, data] = dia.split('-').map(Number);
    const meiaNoite = criarDataNoFuso(ano, mes, data, 0, 0).getTime();
    const abertura = criarDataNoFuso(
      ano, mes, data,
      Math.floor(jornada.inicioMinutos / 60),
      jornada.inicioMinutos % 60,
    ).getTime();
    const fechamento = criarDataNoFuso(
      ano, mes, data,
      Math.floor(jornada.fimMinutos / 60),
      jornada.fimMinutos % 60,
    ).getTime();
    const proximaMeiaNoite = criarDataNoFuso(ano, mes, data + 1, 0, 0).getTime();

    fechado += calcularSobreposicao(inicioMs, fimMs, meiaNoite, abertura);
    fechado += calcularSobreposicao(inicioMs, fimMs, fechamento, proximaMeiaNoite);
    dia = adicionarDiasDataLocal(dia, 1);
  }

  return Math.max(0, Math.min(fimMs - inicioMs, fechado));
}

function calcularTempoComercial(inicio, fim = new Date()) {
  const inicioMs = normalizarInstante(inicio, 'início');
  const fimMs = normalizarInstante(fim, 'fim');
  return Math.max(0, fimMs - inicioMs - calcularTempoForaHorario(inicioMs, fimMs));
}

function retrocederTempoComercial(fim, duracaoMs) {
  let cursor = normalizarInstante(fim, 'fim');
  let restante = Math.max(0, Number(duracaoMs) || 0);

  while (restante > 0) {
    const dia = hojeStr(new Date(cursor));
    const [ano, mes, data] = dia.split('-').map(Number);
    const abertura = criarDataNoFuso(
      ano, mes, data,
      Math.floor(jornada.inicioMinutos / 60),
      jornada.inicioMinutos % 60,
    ).getTime();
    const fechamento = criarDataNoFuso(
      ano, mes, data,
      Math.floor(jornada.fimMinutos / 60),
      jornada.fimMinutos % 60,
    ).getTime();

    if (cursor > fechamento) {
      cursor = fechamento;
      continue;
    }
    if (cursor <= abertura) {
      const diaAnterior = adicionarDiasDataLocal(dia, -1);
      const [anoAnterior, mesAnterior, dataAnterior] = diaAnterior.split('-').map(Number);
      cursor = criarDataNoFuso(
        anoAnterior, mesAnterior, dataAnterior,
        Math.floor(jornada.fimMinutos / 60),
        jornada.fimMinutos % 60,
      ).getTime();
      continue;
    }

    const disponivel = cursor - abertura;
    const consumido = Math.min(restante, disponivel);
    cursor -= consumido;
    restante -= consumido;
  }

  return new Date(cursor);
}

function calcularAtraso(salarioPorTurno, atrasoMs) {
  const salario = Math.max(0, Math.floor(Number(salarioPorTurno) || 0));
  const atraso = Math.min(
    jornada.toleranciaMs,
    Math.max(0, Number(atrasoMs) || 0),
  );
  if (!salario || !atraso) return 0;

  return Math.min(
    salario,
    Math.round(salario * atraso / jornada.intervaloTurnosMs),
  );
}

function formatarDuracao(ms) {
  const totalMinutos = Math.ceil(Math.max(0, ms) / 60_000);
  const horas = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;
  if (horas && minutos) return horas + 'h ' + minutos + 'min';
  if (horas) return horas + 'h';
  return minutos + 'min';
}

module.exports = {
  dentroDoHorario,
  calcularTempoForaHorario,
  calcularTempoComercial,
  retrocederTempoComercial,
  calcularAtraso,
  formatarDuracao,
};
