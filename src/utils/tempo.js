'use strict';

// Fonte única de verdade para o fuso horário e operações de calendário do Tico.
const TZ = 'America/Sao_Paulo';
const LOCALE = 'pt-BR';
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

function normalizarData(data = new Date()) {
  const valor = data instanceof Date ? data : new Date(data);
  if (!Number.isFinite(valor.getTime())) {
    throw new TypeError('Data inválida para operação de horário.');
  }
  return valor;
}

function obterPartesDataHora(data = new Date(), opcoes = {}) {
  const instante = normalizarData(data);
  const formatador = new Intl.DateTimeFormat('en-CA', {
    calendar: 'gregory',
    numberingSystem: 'latn',
    timeZone: TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    ...opcoes,
    timeZone: TZ,
  });

  return Object.fromEntries(
    formatador.formatToParts(instante).map(parte => [parte.type, parte.value]),
  );
}

/** Retorna data e hora de um instante no fuso de Brasília. */
function agoraLocal(data = new Date()) {
  const partes = obterPartesDataHora(data);
  const diaSemana = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
    .indexOf(String(partes.weekday).toLowerCase().slice(0, 3));

  return {
    ano: Number(partes.year),
    mes: Number(partes.month),
    dia: Number(partes.day),
    hora: Number(partes.hour),
    minuto: Number(partes.minute),
    segundo: Number(partes.second),
    diaSemana,
    iso: `${partes.year}-${partes.month}-${partes.day}`,
  };
}

function hojeStr(data = new Date()) {
  return agoraLocal(data).iso;
}

function obterMinutosDia(data = new Date()) {
  const partes = agoraLocal(data);
  return partes.hora * 60 + partes.minuto;
}

function obterOffsetFuso(data = new Date()) {
  const instante = normalizarData(data);
  const partes = agoraLocal(instante);
  const localComoUtc = Date.UTC(
    partes.ano, partes.mes - 1, partes.dia,
    partes.hora, partes.minuto, partes.segundo,
  );
  return localComoUtc - Math.floor(instante.getTime() / 1000) * 1000;
}

function criarDataNoFuso(ano, mes, dia, hora = 0, minuto = 0, segundo = 0) {
  const horarioLocalComoUtc = Date.UTC(ano, mes - 1, dia, hora, minuto, segundo);
  let instante = horarioLocalComoUtc;

  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    instante = horarioLocalComoUtc - obterOffsetFuso(new Date(instante));
  }

  return new Date(instante);
}

function adicionarDiasDataLocal(dataLocal, quantidade = 1) {
  const data = new Date(`${dataLocal}T00:00:00.000Z`);
  if (Number.isNaN(data.getTime()) || !Number.isFinite(Number(quantidade))) {
    throw new TypeError('Data ou quantidade de dias inválida.');
  }
  data.setUTCDate(data.getUTCDate() + Math.trunc(Number(quantidade)));
  return data.toISOString().slice(0, 10);
}

function formatarData(data, opcoes = {}) {
  const padrao = Object.keys(opcoes).length
    ? opcoes
    : { day: '2-digit', month: '2-digit', year: 'numeric' };
  return new Intl.DateTimeFormat(LOCALE, { ...padrao, timeZone: TZ })
    .format(normalizarData(data));
}

function formatarHora(data, opcoes = {}) {
  // Opções adicionais complementam a hora padrão; por exemplo, incluir
  // segundos não pode remover as partes de hora e minuto.
  const padrao = {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...opcoes,
  };
  return new Intl.DateTimeFormat(LOCALE, { ...padrao, timeZone: TZ })
    .format(normalizarData(data));
}

function formatarDataHora(data, opcoes = {}) {
  const padrao = Object.keys(opcoes).length
    ? { hourCycle: 'h23', ...opcoes }
    : {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    };
  return new Intl.DateTimeFormat(LOCALE, { ...padrao, timeZone: TZ })
    .format(normalizarData(data));
}

/** Diferença em dias entre duas strings 'YYYY-MM-DD' (b - a). */
function diffDias(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

function parseDuracao(txt) {
  const m = String(txt || '').toLowerCase().trim().match(/^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null;
  const [, d = 0, h = 0, mi = 0, s = 0] = m;
  return (((Number(d) * 24 + Number(h)) * 60 + Number(mi)) * 60 + Number(s)) * 1000;
}

function formatarDuracao(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [d && `${d}d`, h && `${h}h`, m && `${m}min`, (!d && !h && !m) && `${s}s`]
    .filter(Boolean).join(' ');
}

module.exports = {
  TZ,
  LOCALE,
  SEMANA,
  normalizarData,
  obterPartesDataHora,
  agoraLocal,
  hojeStr,
  obterMinutosDia,
  obterOffsetFuso,
  criarDataNoFuso,
  adicionarDiasDataLocal,
  formatarData,
  formatarHora,
  formatarDataHora,
  diffDias,
  parseDuracao,
  formatarDuracao,
};
