'use strict';

const mongoose = require('mongoose');

const ETAPAS_AUDITORIA = Object.freeze([
  'recepcao',
  'deduplicacao',
  'encaminhamento',
  'analise',
  'extracao',
  'deteccao',
  'configuracao',
  'identidade',
  'decisao',
  'exclusao',
  'remocao',
  'notificacao',
  'erro',
]);
const RESULTADOS_AUDITORIA = Object.freeze([
  'iniciado',
  'sucesso',
  'falha',
  'ignorado',
  'nao-confirmado',
  'indeterminado',
]);
const MODOS_MODERACAO = Object.freeze(['del', 'adv', 'ban', 'adv_del']);
const ORIGENS_SOCKET = Object.freeze(['tico-principal', 'sentinela']);
const INCIDENT_ID_RE = /^al-[a-f0-9]{61}$/u;
const CORRELATION_ID_RE = /^wa(?:-sem-id)?-[a-f0-9]{64}$/u;
const GROUP_JID_RE = /^[0-9A-Za-z._:-]{1,150}@g\.us$/u;
const HASH_RE = /^[a-f0-9]{32}$/u;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const DEFAULT_TIMELINE_SIZE = 250;
const MAX_TIMELINE_SIZE = 500;

function textoQuery(query, key) {
  const value = query?.[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new TypeError('Parâmetro inválido: ' + key + '.');
  }
  return value.trim();
}

function inteiroQuery(query, key, fallback, min, max) {
  const raw = textoQuery(query, key);
  if (raw === null) return fallback;
  if (!/^\d{1,9}$/u.test(raw)) {
    throw new TypeError('Parâmetro numérico inválido: ' + key + '.');
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError('Parâmetro fora do limite: ' + key + '.');
  }
  return value;
}

function dataQuery(query, key) {
  const raw = textoQuery(query, key);
  if (raw === null) return null;
  if (raw.length > 40) throw new TypeError('Data inválida: ' + key + '.');
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('Data inválida: ' + key + '.');
  }
  return date;
}

function parseAuditFilters(query = {}) {
  const pagina = inteiroQuery(query, 'pagina', 1, 1, 1_000_000);
  const limite = inteiroQuery(query, 'limite', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const inicio = dataQuery(query, 'inicio');
  const fim = dataQuery(query, 'fim');
  if (inicio && fim && inicio > fim) {
    throw new RangeError('A data inicial não pode ser posterior à data final.');
  }

  const etapa = textoQuery(query, 'etapa');
  if (etapa && !ETAPAS_AUDITORIA.includes(etapa)) {
    throw new TypeError('Etapa de auditoria inválida.');
  }
  const resultado = textoQuery(query, 'resultado');
  if (resultado && !RESULTADOS_AUDITORIA.includes(resultado)) {
    throw new TypeError('Resultado de auditoria inválido.');
  }
  const origemSocket = textoQuery(query, 'origemSocket');
  if (origemSocket && !ORIGENS_SOCKET.includes(origemSocket)) {
    throw new TypeError('Origem de socket inválida.');
  }
  const modo = textoQuery(query, 'modo');
  if (modo && !MODOS_MODERACAO.includes(modo)) {
    throw new TypeError('Modo de moderação inválido.');
  }
  const incidenteId = textoQuery(query, 'incidenteId');
  if (incidenteId && !INCIDENT_ID_RE.test(incidenteId)) {
    throw new TypeError('Identificador de incidente inválido.');
  }
  const correlacaoId = textoQuery(query, 'correlacaoId');
  if (correlacaoId && !CORRELATION_ID_RE.test(correlacaoId)) {
    throw new TypeError('Identificador de correlação inválido.');
  }
  const grupo = textoQuery(query, 'grupo');
  if (grupo && !GROUP_JID_RE.test(grupo)) {
    throw new TypeError('Identificador de grupo inválido.');
  }
  const consequencia = textoQuery(query, 'consequencia');
  const allowedConsequences = [
    'participante-removido-mensagem-apagada',
    'participante-removido-mensagem-nao-apagada',
    'mensagem-apagada-e-advertencia-enviada',
    'mensagem-apagada',
    'advertencia-enviada',
    'mensagem-apagada-sem-advertencia-confirmada',
    'advertencia-enviada-sem-exclusao-confirmada',
    'remocao-nao-confirmada',
    'falha',
    'nenhuma',
  ];
  if (consequencia && !allowedConsequences.includes(consequencia)) {
    throw new TypeError('Consequência final inválida.');
  }

  return {
    pagina,
    limite,
    inicio,
    fim,
    etapa,
    resultado,
    origemSocket,
    modo,
    incidenteId,
    correlacaoId,
    grupo,
    consequencia,
  };
}

function parseTimelineLimit(query = {}) {
  const raw = textoQuery(query, 'limite');
  if (raw === null) return DEFAULT_TIMELINE_SIZE;
  if (!/^\d{1,4}$/u.test(raw)) {
    throw new TypeError('Limite da linha temporal inválido.');
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMELINE_SIZE) {
    throw new RangeError('Limite da linha temporal fora do intervalo permitido.');
  }
  return value;
}

function parseTimelineCursor(query = {}) {
  const raw = textoQuery(query, 'cursor');
  if (raw === null) return null;
  if (raw.length > 40) throw new TypeError('Cursor da linha temporal inválido.');

  const match = /^([0-9a-z]{1,10})_([a-f0-9]{24})$/u.exec(raw);
  if (!match) throw new TypeError('Cursor da linha temporal inválido.');

  const timestampMs = Number.parseInt(match[1], 36);
  const timestamp = new Date(timestampMs);
  if (!Number.isSafeInteger(timestampMs) || timestampMs < 1
    || !Number.isFinite(timestamp.getTime())) {
    throw new TypeError('Data do cursor da linha temporal inválida.');
  }
  return {
    timestamp,
    id: match[2],
  };
}

function criarCursorTimeline(log) {
  const timestampMs = new Date(log?.timestamp).getTime();
  const id = log?._id ? String(log._id).toLowerCase() : '';
  if (!Number.isSafeInteger(timestampMs) || timestampMs < 1 || !/^[a-f0-9]{24}$/u.test(id)) {
    return null;
  }
  return timestampMs.toString(36) + '_' + id;
}

function buildAuditFilter(filters = {}) {
  const filter = { 'auditoriaAntiLink.incidenteId': { $exists: true } };
  if (filters.incidenteId) {
    filter['auditoriaAntiLink.incidenteId'] = filters.incidenteId;
  }
  if (filters.correlacaoId) {
    filter['auditoriaAntiLink.correlacaoId'] = filters.correlacaoId;
  }
  if (filters.grupo) filter.grupo = filters.grupo;
  if (filters.etapa) filter['auditoriaAntiLink.etapa'] = filters.etapa;
  if (filters.resultado) filter['auditoriaAntiLink.resultado'] = filters.resultado;
  if (filters.origemSocket) filter['auditoriaAntiLink.origemSocket'] = filters.origemSocket;
  if (filters.modo) {
    filter.$or = [
      { 'auditoriaAntiLink.moderacao.modoSolicitado': filters.modo },
      { 'auditoriaAntiLink.moderacao.modoExecutado': filters.modo },
    ];
  }
  if (filters.consequencia) {
    filter['auditoriaAntiLink.moderacao.consequenciaFinal'] = filters.consequencia;
  }
  if (filters.inicio || filters.fim) {
    filter.timestamp = {};
    if (filters.inicio) filter.timestamp.$gte = filters.inicio;
    if (filters.fim) filter.timestamp.$lte = filters.fim;
  }
  return filter;
}

function toArraySafe(value, max = 40) {
  return Array.isArray(value)
    ? value.filter(item => typeof item === 'string').slice(0, max)
    : [];
}

function sanitizarRecepcao(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    tipoUpsert: value.tipoUpsert || null,
    elegivelPorPolitica: value.elegivelPorPolitica ?? null,
    elegivelParaProcessamento: value.elegivelParaProcessamento ?? null,
    motivoElegibilidade: typeof value.motivoElegibilidade === 'string'
      ? value.motivoElegibilidade.slice(0, 100) : null,
    payloadDisponivel: value.payloadDisponivel ?? null,
    fromMe: value.fromMe ?? null,
    tipoJidConversa: value.tipoJidConversa || null,
    idMensagemDisponivel: value.idMensagemDisponivel ?? null,
    correlacaoConfiavel: value.correlacaoConfiavel ?? null,
    ordemRecepcaoProcesso: value.ordemRecepcaoProcesso ?? null,
    socketPrincipalDisponivel: value.socketPrincipalDisponivel ?? null,
    receivedAt: value.receivedAt || null,
  };
}

function sanitizarAnalise(value) {
  if (!value || typeof value !== 'object') return null;
  const keys = [
    'quantidadeCamposTexto',
    'caracteresExtraidos',
    'caracteresNormalizados',
    'textoAlterado',
    'nfkcAlterouTexto',
    'caracteresFormatacaoInvisivel',
    'esquemasObfuscados',
    'separadoresDominioObfuscados',
    'metadadosPagamentoPresentes',
    'metadadosPagamentoAnalisados',
    'providerParamsParseados',
    'messageParamsParseados',
    'quantidadeCamposUrlPagamento',
  ];
  const output = {};
  for (const key of keys) {
    if (value[key] !== undefined) output[key] = value[key];
  }
  output.camposTextoExtraidos = toArraySafe(value.camposTextoExtraidos);
  output.camposUrlPagamento = toArraySafe(value.camposUrlPagamento);
  return output;
}

function sanitizarDeteccao(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    tipo: value.tipo || null,
    regra: typeof value.regra === 'string' ? value.regra.slice(0, 120) : null,
    quantidadeSinais: value.quantidadeSinais ?? null,
    indicadores: toArraySafe(value.indicadores, 30),
    camposAnalisados: toArraySafe(value.camposAnalisados, 40),
    dominiosDetectados: value.dominiosDetectados ?? null,
    dominiosComuns: value.dominiosComuns ?? null,
    conviteGrupoNativo: value.conviteGrupoNativo ?? null,
    gruposMencionadosExternos: value.gruposMencionadosExternos ?? null,
    linkConviteWhatsApp: value.linkConviteWhatsApp ?? null,
    spamMigracaoGrupo: value.spamMigracaoGrupo ?? null,
    violacaoAntiLinkGp: value.violacaoAntiLinkGp ?? null,
    mensagemPagamento: value.mensagemPagamento ?? null,
    linkBloqueado: value.linkBloqueado ?? null,
  };
}

function sanitizarConfiguracao(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    antiLinkAtivo: value.antiLinkAtivo ?? null,
    antiLinkGpAtivo: value.antiLinkGpAtivo ?? null,
    antiLinkMode: value.antiLinkMode || null,
    antiLinkGpMode: value.antiLinkGpMode || null,
    quantidadeLinksPermitidos: value.quantidadeLinksPermitidos ?? null,
    origemConfiguracao: value.origemConfiguracao || null,
  };
}

function sanitizarIdentidade(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    estado: value.estado || null,
    tipoRemetente: value.tipoRemetente || null,
    tipoParticipante: value.tipoParticipante || null,
    fonteValidacao: value.fonteValidacao || null,
    papelNoGrupo: value.papelNoGrupo || null,
    verificacaoAdmin: value.verificacaoAdmin || null,
    quantidadeIdentidadesAlternativas: value.quantidadeIdentidadesAlternativas ?? null,
  };
}

function sanitizarModeracao(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    operacao: value.operacao || null,
    estado: value.estado || null,
    modoSolicitado: value.modoSolicitado || null,
    modoExecutado: value.modoExecutado || null,
    fontesFiltros: toArraySafe(value.fontesFiltros, 12),
    tentativa: value.tentativa ?? null,
    contingencia: value.contingencia ?? null,
    alvoTipo: value.alvoTipo || null,
    codigoResposta: value.codigoResposta || null,
    idRespostaHash: typeof value.idRespostaHash === 'string' && HASH_RE.test(value.idRespostaHash)
      ? value.idRespostaHash : null,
    respostaRecebida: value.respostaRecebida ?? null,
    alvoCorrespondenteResposta: value.alvoCorrespondenteResposta ?? null,
    confirmadoPeloWhatsapp: value.confirmadoPeloWhatsapp ?? null,
    consequenciaFinal: value.consequenciaFinal || null,
  };
}

function sanitizarEventoAuditoria(log) {
  const audit = log?.auditoriaAntiLink || {};
  return {
    id: log?._id ? String(log._id) : null,
    incidenteId: audit.incidenteId || null,
    correlacaoId: audit.correlacaoId || null,
    mensagemId: audit.mensagemId || null,
    grupo: typeof log?.grupo === 'string' ? log.grupo : null,
    timestamp: log?.timestamp || null,
    etapa: audit.etapa || null,
    ator: audit.ator || null,
    origemSocket: audit.origemSocket || null,
    sentinelaId:['sentinela-1','sentinela-2'].includes(audit.sentinelaId)?audit.sentinelaId:null,
    acao: audit.acao || null,
    resultado: audit.resultado || null,
    motivo: typeof audit.motivo === 'string' ? audit.motivo.slice(0, 300) : null,
    tiposMensagem: toArraySafe(audit.tiposMensagem, 20),
    recepcao: sanitizarRecepcao(audit.recepcao),
    analise: sanitizarAnalise(audit.analise),
    deteccao: sanitizarDeteccao(audit.deteccao),
    configuracao: sanitizarConfiguracao(audit.configuracao),
    identidade: sanitizarIdentidade(audit.identidade),
    moderacao: sanitizarModeracao(audit.moderacao),
  };
}

function criarPipelineIncidentes(filter, pagina, limite) {
  return [
    { $match: filter },
    { $sort: { timestamp: -1, _id: -1 } },
    {
      $group: {
        _id: '$auditoriaAntiLink.incidenteId',
        incidenteId: { $first: '$auditoriaAntiLink.incidenteId' },
        correlacaoId: { $first: '$auditoriaAntiLink.correlacaoId' },
        mensagemId: { $first: '$auditoriaAntiLink.mensagemId' },
        grupo: { $first: '$grupo' },
        primeiroEvento: { $min: '$timestamp' },
        ultimoEvento: { $max: '$timestamp' },
        quantidadeEventos: { $sum: 1 },
        etapas: { $addToSet: '$auditoriaAntiLink.etapa' },
        origensSocket: { $addToSet: '$auditoriaAntiLink.origemSocket' },
        ultimo: {
          $first: {
            etapa: '$auditoriaAntiLink.etapa',
            ator: '$auditoriaAntiLink.ator',
            origemSocket: '$auditoriaAntiLink.origemSocket',
            sentinelaId:'$auditoriaAntiLink.sentinelaId',
            acao: '$auditoriaAntiLink.acao',
            resultado: '$auditoriaAntiLink.resultado',
            motivo: '$auditoriaAntiLink.motivo',
            moderacao: '$auditoriaAntiLink.moderacao',
          },
        },
      },
    },
    { $sort: { ultimoEvento: -1, _id: -1 } },
    { $skip: (pagina - 1) * limite },
    { $limit: limite },
  ];
}

async function listarIncidentesAuditoria(BotLog, query = {}) {
  const filters = parseAuditFilters(query);
  const filter = buildAuditFilter(filters);
  const [incidentes, contagem] = await Promise.all([
    BotLog.aggregate(criarPipelineIncidentes(filter, filters.pagina, filters.limite)),
    BotLog.aggregate([
      { $match: filter },
      { $group: { _id: '$auditoriaAntiLink.incidenteId' } },
      { $count: 'total' },
    ]),
  ]);
  const total = Number(contagem?.[0]?.total || 0);
  return {
    pagina: filters.pagina,
    limite: filters.limite,
    total,
    paginas: total ? Math.ceil(total / filters.limite) : 0,
    incidentes: (incidentes || []).map(item => ({
      incidenteId: item.incidenteId,
      correlacaoId: item.correlacaoId,
      mensagemId: item.mensagemId,
      grupo: item.grupo || null,
      primeiroEvento: item.primeiroEvento || null,
      ultimoEvento: item.ultimoEvento || null,
      quantidadeEventos: Number(item.quantidadeEventos || 0),
      etapas: toArraySafe(item.etapas, 20),
      origensSocket: toArraySafe(item.origensSocket, 4),
      ultimo: item.ultimo ? {
        ...item.ultimo,
        motivo: typeof item.ultimo.motivo === 'string' ? item.ultimo.motivo.slice(0, 300) : null,
        moderacao: sanitizarModeracao(item.ultimo.moderacao),
      } : null,
    })),
  };
}

async function obterEventosAuditoria(BotLog, {
  incidenteId = null,
  correlacaoId = null,
  grupo = null,
  limite = DEFAULT_TIMELINE_SIZE,
  cursor = null,
} = {}) {
  if (incidenteId && !INCIDENT_ID_RE.test(incidenteId)) {
    throw new TypeError('Identificador de incidente inválido.');
  }
  if (correlacaoId && !CORRELATION_ID_RE.test(correlacaoId)) {
    throw new TypeError('Identificador de correlação inválido.');
  }
  if (!incidenteId && !correlacaoId) {
    throw new TypeError('Informe um incidente ou uma correlação.');
  }
  if (!Number.isInteger(limite) || limite < 1 || limite > MAX_TIMELINE_SIZE) {
    throw new RangeError('Limite da linha temporal inválido.');
  }

  const filter = { 'auditoriaAntiLink.incidenteId': { $exists: true } };
  if (incidenteId) filter['auditoriaAntiLink.incidenteId'] = incidenteId;
  if (correlacaoId) filter['auditoriaAntiLink.correlacaoId'] = correlacaoId;
  if (grupo !== null) {
    if (typeof grupo !== 'string' || !GROUP_JID_RE.test(grupo)) throw new TypeError('Identificador de grupo inválido.');
    filter.grupo = grupo;
  }

  let findFilter = filter;
  if (cursor !== null) {
    if (!cursor || !(cursor.timestamp instanceof Date)
      || !Number.isFinite(cursor.timestamp.getTime())
      || typeof cursor.id !== 'string'
      || !/^[a-f0-9]{24}$/u.test(cursor.id)) {
      throw new TypeError('Cursor da linha temporal inválido.');
    }
    findFilter = {
      $and: [
        filter,
        {
          $or: [
            { timestamp: { $lt: cursor.timestamp } },
            {
              timestamp: cursor.timestamp,
              _id: { $lt: new mongoose.Types.ObjectId(cursor.id) },
            },
          ],
        },
      ],
    };
  }

  const [eventos, total] = await Promise.all([
    BotLog.find(findFilter)
      .select('timestamp grupo auditoriaAntiLink')
      .sort({ timestamp: -1, _id: -1 })
      .limit(limite + 1)
      .lean(),
    BotLog.countDocuments(filter),
  ]);
  const temMaisAntigos = eventos.length > limite;
  const selecionados = eventos.slice(0, limite);
  const proximoCursor = temMaisAntigos
    ? criarCursorTimeline(selecionados.at(-1))
    : null;
  return {
    total,
    limite,
    temMaisAntigos: temMaisAntigos && Boolean(proximoCursor),
    proximoCursor,
    ordem: 'cronologica',
    eventos: selecionados.reverse().map(sanitizarEventoAuditoria),
  };
}

module.exports = {
  ETAPAS_AUDITORIA,
  RESULTADOS_AUDITORIA,
  MODOS_MODERACAO,
  INCIDENT_ID_RE,
  CORRELATION_ID_RE,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  DEFAULT_TIMELINE_SIZE,
  MAX_TIMELINE_SIZE,
  parseAuditFilters,
  parseTimelineLimit,
  parseTimelineCursor,
  criarCursorTimeline,
  buildAuditFilter,
  sanitizarEventoAuditoria,
  criarPipelineIncidentes,
  listarIncidentesAuditoria,
  obterEventosAuditoria,
};
