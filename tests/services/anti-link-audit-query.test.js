'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseAuditFilters,
  parseTimelineLimit,
  parseTimelineCursor,
  buildAuditFilter,
  sanitizarEventoAuditoria,
  listarIncidentesAuditoria,
  obterEventosAuditoria,
} = require('../../src/services/tico-security/anti-link-audit-query');

const incidenteId = 'al-' + 'a'.repeat(61);
const correlacaoId = 'wa-' + 'b'.repeat(64);
const grupo = '120363000000000001@g.us';

test('valida filtros e aplica paginação limitada para a lista de incidentes', () => {
  const filters = parseAuditFilters({
    pagina: '2',
    limite: '40',
    etapa: 'remocao',
    resultado: 'nao-confirmado',
    origemSocket: 'sentinela',
    modo: 'adv_del',
    incidenteId,
    correlacaoId,
    grupo,
    inicio: '2026-12-01T00:00:00.000Z',
    fim: '2026-12-26T23:59:59.000Z',
  });

  assert.equal(filters.pagina, 2);
  assert.equal(filters.limite, 40);
  assert.equal(filters.etapa, 'remocao');
  assert.equal(filters.resultado, 'nao-confirmado');
  assert.equal(filters.origemSocket, 'sentinela');
  assert.equal(filters.modo, 'adv_del');
  assert.equal(filters.incidenteId, incidenteId);
  assert.equal(filters.correlacaoId, correlacaoId);
  assert.equal(filters.grupo, grupo);
  assert.ok(filters.inicio instanceof Date);
  assert.ok(filters.fim instanceof Date);

  assert.throws(() => parseAuditFilters({ pagina: '0' }), /fora do limite/i);
  assert.throws(() => parseAuditFilters({ limite: '101' }), /fora do limite/i);
  assert.throws(() => parseAuditFilters({ pagina: '2abc' }), /numérico inválido/i);
  assert.throws(() => parseAuditFilters({ etapa: 'executar-comando' }), /etapa.*inválida/i);
  assert.throws(() => parseAuditFilters({ resultado: 'success' }), /resultado.*inválido/i);
  assert.throws(() => parseAuditFilters({ origemSocket: 'sentinela-admin' }), /origem.*inválida/i);
  assert.throws(() => parseAuditFilters({ modo: 'root' }), /modo.*inválido/i);
  assert.throws(() => parseAuditFilters({ grupo: 'javascript:.*' }), /grupo.*inválido/i);
  assert.throws(() => parseAuditFilters({ inicio: '2026-12-27', fim: '2026-12-01' }), /posterior/i);
});

test('valida limite da linha temporal sem aceitar arrays, injecção ou valores excessivos', () => {
  assert.equal(parseTimelineLimit({}), 250);
  assert.equal(parseTimelineLimit({ limite: '500' }), 500);
  assert.throws(() => parseTimelineLimit({ limite: '0' }), /intervalo/i);
  assert.throws(() => parseTimelineLimit({ limite: '501' }), /intervalo/i);
  assert.throws(() => parseTimelineLimit({ limite: '10x' }), /inválido/i);
  assert.throws(() => parseTimelineLimit({ limite: ['2'] }), /inválido/i);

  assert.equal(parseTimelineCursor({}), null);
  const cursor = parseTimelineCursor({
    cursor: Date.parse('2026-12-26T05:00:00.000Z').toString(36) + '_' + 'a'.repeat(24),
  });
  assert.equal(cursor.timestamp.toISOString(), '2026-12-26T05:00:00.000Z');
  assert.equal(cursor.id, 'a'.repeat(24));
  assert.throws(() => parseTimelineCursor({ cursor: ['bad'] }), /inválido/i);
  assert.throws(() => parseTimelineCursor({ cursor: 'bad-cursor' }), /inválido/i);
  assert.throws(() => parseTimelineCursor({ cursor: '0_' + 'a'.repeat(24) }), /data.*inválida/i);
});

test('constrói filtro Mongo com valores exactos e sem regex fornecida pelo cliente', () => {
  const filter = buildAuditFilter({
    etapa: 'remocao',
    resultado: 'nao-confirmado',
    origemSocket: 'sentinela',
    modo: 'ban',
    grupo,
    inicio: new Date('2026-12-01T00:00:00.000Z'),
    fim: new Date('2026-12-26T00:00:00.000Z'),
  });

  assert.equal(filter['auditoriaAntiLink.incidenteId'].$exists, true);
  assert.equal(filter['auditoriaAntiLink.etapa'], 'remocao');
  assert.equal(filter['auditoriaAntiLink.resultado'], 'nao-confirmado');
  assert.equal(filter['auditoriaAntiLink.origemSocket'], 'sentinela');
  assert.deepEqual(filter.$or, [
    { 'auditoriaAntiLink.moderacao.modoSolicitado': 'ban' },
    { 'auditoriaAntiLink.moderacao.modoExecutado': 'ban' },
  ]);
  assert.equal(filter.grupo, grupo);
  assert.equal(filter.timestamp.$gte.toISOString(), '2026-12-01T00:00:00.000Z');
});

test('serializer da linha temporal exclui conteúdo bruto, JIDs do remetente e campos desconhecidos', () => {
  const serialized = sanitizarEventoAuditoria({
    _id: 'log-id',
    grupo,
    timestamp: new Date('2026-12-26T05:00:00.000Z'),
    conteudoIntegral: 'mensagem privada que nunca deve sair',
    auditoriaAntiLink: {
      incidenteId,
      correlacaoId,
      mensagemId: 'wamid-private-message',
      etapa: 'remocao',
      ator: 'tico-principal',
      origemSocket: 'sentinela',
      acao: 'removeu-participante',
      resultado: 'nao-confirmado',
      motivo: 'resposta-nao-confirmou-remocao-do-alvo',
      remetenteJid: '5511999999999@s.whatsapp.net',
      urlOriginal: 'https://private.example/invite',
      moderacao: {
        operacao: 'remover-participante',
        estado: 'nao-confirmada',
        modoSolicitado: 'adv_del',
        modoExecutado: 'ban',
        fontesFiltros: ['anti-link'],
        tentativa: true,
        contingencia: true,
        alvoTipo: 'lid',
        codigoResposta: '403',
        confirmadoPeloWhatsapp: false,
        participanteJid: '1234567890@lid',
        campoSecreto: 'do-not-return',
      },
    },
  });

  assert.equal(serialized.incidenteId, incidenteId);
  assert.equal(serialized.origemSocket, 'sentinela');
  assert.equal(serialized.moderacao.confirmadoPeloWhatsapp, false);
  assert.equal(serialized.moderacao.alvoTipo, 'lid');
  assert.equal(serialized.remetenteJid, undefined);
  assert.equal(serialized.urlOriginal, undefined);
  assert.equal(serialized.conteudoIntegral, undefined);
  assert.equal(serialized.moderacao.participanteJid, undefined);
  assert.equal(serialized.moderacao.campoSecreto, undefined);
  assert.doesNotMatch(JSON.stringify(serialized), /mensagem privada|private\\.example|5511999999999|1234567890@lid|do-not-return/);
});

test('lista incidentes agrega eventos, respeita filtros, sort e paginação', async () => {
  const calls = [];
  const BotLog = {
    aggregate: async pipeline => {
      calls.push(pipeline);
      if (pipeline.some(stage => stage.$count)) return [{ total: 3 }];
      return [{
        incidenteId,
        correlacaoId,
        mensagemId: 'wamid-01',
        grupo,
        primeiroEvento: new Date('2026-12-26T05:00:00.000Z'),
        ultimoEvento: new Date('2026-12-26T05:00:05.000Z'),
        quantidadeEventos: 7,
        etapas: ['recepcao', 'remocao'],
        origensSocket: ['sentinela', 'tico-principal'],
        ultimo: {
          etapa: 'remocao',
          ator: 'tico-principal',
          origemSocket: 'sentinela',
          resultado: 'nao-confirmado',
          moderacao: {
            operacao: 'remover-participante',
            estado: 'nao-confirmada',
            modoSolicitado: 'adv_del',
            modoExecutado: 'ban',
            confirmadoPeloWhatsapp: false,
          },
        },
      }];
    },
  };

  const result = await listarIncidentesAuditoria(BotLog, {
    pagina: '2',
    limite: '10',
    etapa: 'remocao',
    grupo,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0][0].$match['auditoriaAntiLink.etapa'], 'remocao');
  assert.equal(calls[0][0].$match.grupo, grupo);
  assert.equal(calls[0][1].$sort.timestamp, -1);
  assert.equal(calls[0][4].$skip, 10);
  assert.equal(calls[0][5].$limit, 10);
  assert.equal(calls[1][1].$group._id, '$auditoriaAntiLink.incidenteId');
  assert.equal(result.total, 3);
  assert.equal(result.paginas, 1);
  assert.equal(result.incidentes[0].quantidadeEventos, 7);
  assert.equal(result.incidentes[0].ultimo.moderacao.confirmadoPeloWhatsapp, false);
});

test('linha temporal devolve os eventos mais recentes em ordem cronológica e sanitizados', async () => {
  const now = new Date('2026-12-26T05:00:00.000Z');
  const databaseEvents = [
    { _id: '000000000000000000000003', timestamp: new Date(now.getTime() + 3000), grupo, auditoriaAntiLink: { incidenteId, etapa: 'remocao', ator: 'tico-principal', resultado: 'sucesso' } },
    { _id: '000000000000000000000002', timestamp: new Date(now.getTime() + 2000), grupo, auditoriaAntiLink: { incidenteId, etapa: 'exclusao', ator: 'tico-principal', resultado: 'sucesso' } },
    { _id: '000000000000000000000001', timestamp: new Date(now.getTime() + 1000), grupo, auditoriaAntiLink: { incidenteId, etapa: 'recepcao', ator: 'sentinela', resultado: 'iniciado' } },
  ];
  let selected;
  const BotLog = {
    find: filter => {
      selected = { filter };
      return {
        select(value) { selected.projection = value; return this; },
        sort(value) { selected.sort = value; return this; },
        limit(value) { selected.limit = value; return this; },
        lean: async () => databaseEvents.slice(0, selected.limit),
      };
    },
    countDocuments: async filter => {
      assert.deepEqual(filter, selected.filter);
      return 9;
    },
  };

  const result = await obterEventosAuditoria(BotLog, { incidenteId, limite: 2 });
  assert.equal(selected.filter['auditoriaAntiLink.incidenteId'], incidenteId);
  assert.equal(selected.projection, 'timestamp grupo auditoriaAntiLink');
  assert.equal(selected.sort.timestamp, -1);
  assert.equal(selected.limit, 3);
  assert.equal(result.total, 9);
  assert.equal(result.temMaisAntigos, true);
  assert.equal(result.eventos.length, 2);
  assert.deepEqual(result.eventos.map(event => event.id), [
    '000000000000000000000002',
    '000000000000000000000003',
  ]);
  assert.equal(result.ordem, 'cronologica');
  assert.ok(result.proximoCursor);
});

test('linha temporal pagina eventos antigos por cursor sem lacunas nem duplicações', async () => {
  const baseTime = Date.parse('2026-12-26T05:00:00.000Z');
  const databaseEvents = [5, 4, 3, 2, 1].map(number => ({
    _id: number.toString(16).padStart(24, '0'),
    timestamp: new Date(baseTime + (number === 5 ? 5000 : number >= 2 ? 3000 : 1000)),
    grupo,
    auditoriaAntiLink: { incidenteId, etapa: 'recepcao', ator: 'sentinela', resultado: 'iniciado' },
  }));
  const calls = [];
  const BotLog = {
    find: filter => {
      const call = { filter };
      calls.push(call);
      return {
        select(value) { call.projection = value; return this; },
        sort(value) { call.sort = value; return this; },
        limit(value) { call.limit = value; return this; },
        lean: async () => {
          let events = databaseEvents;
          if (filter.$and) {
            const cursorFilter = filter.$and[1];
            const before = cursorFilter.$or[0].timestamp.$lt.getTime();
            const sameTime = cursorFilter.$or[1].timestamp.getTime();
            const beforeId = String(cursorFilter.$or[1]._id.$lt);
            events = events.filter(event => {
              const time = event.timestamp.getTime();
              return time < before || (time === sameTime && event._id < beforeId);
            });
          }
          return events.slice(0, call.limit);
        },
      };
    },
    countDocuments: async filter => {
      assert.equal(filter.$and, undefined, 'contagem mantém o filtro integral, sem cursor');
      return databaseEvents.length;
    },
  };

  const firstPage = await obterEventosAuditoria(BotLog, { incidenteId, limite: 2 });
  assert.deepEqual(firstPage.eventos.map(event => event.id), [
    '000000000000000000000004',
    '000000000000000000000005',
  ]);
  assert.equal(firstPage.total, 5);
  assert.equal(firstPage.temMaisAntigos, true);

  const cursor = parseTimelineCursor({ cursor: firstPage.proximoCursor });
  const secondPage = await obterEventosAuditoria(BotLog, {
    incidenteId,
    limite: 2,
    cursor,
  });
  assert.deepEqual(secondPage.eventos.map(event => event.id), [
    '000000000000000000000002',
    '000000000000000000000003',
  ]);
  assert.equal(secondPage.temMaisAntigos, true);

  const thirdPage = await obterEventosAuditoria(BotLog, {
    incidenteId,
    limite: 2,
    cursor: parseTimelineCursor({ cursor: secondPage.proximoCursor }),
  });
  assert.deepEqual(thirdPage.eventos.map(event => event.id), [
    '000000000000000000000001',
  ]);
  assert.equal(thirdPage.temMaisAntigos, false);
  assert.equal(thirdPage.proximoCursor, null);

  const allIds = [
    ...secondPage.eventos.map(event => event.id),
    ...firstPage.eventos.map(event => event.id),
  ];
  assert.equal(new Set(allIds).size, allIds.length);
  assert.ok(calls[1].filter.$and, 'a página seguinte usa filtro keyset');
  assert.deepEqual(calls[1].filter.$and[0], {
    'auditoriaAntiLink.incidenteId': incidenteId,
  });
  assert.equal(calls[1].filter.$and[1].$or[1].timestamp.getTime(), baseTime + 3000);
  assert.equal(
    String(calls[1].filter.$and[1].$or[1]._id.$lt),
    '000000000000000000000004',
  );
});

test('linha temporal rejeita cursor interno com estrutura inválida sem consultar MongoDB', async () => {
  const BotLog = { find() { throw new Error('não deveria consultar'); } };
  await assert.rejects(
    obterEventosAuditoria(BotLog, {
      incidenteId,
      cursor: { timestamp: new Date(NaN), id: 'x'.repeat(24) },
    }),
    /cursor.*inválido/i,
  );
});

test('linha temporal exige incidente ou correlação válidos e limita a janela', async () => {
  const BotLog = { find() { throw new Error('não deveria consultar'); } };
  await assert.rejects(
    obterEventosAuditoria(BotLog, { incidenteId: 'not-an-incident' }),
    /identificador de incidente inválido/i,
  );
  await assert.rejects(
    obterEventosAuditoria(BotLog, { correlacaoId: 'bad-correlation' }),
    /identificador de correlação inválido/i,
  );
  await assert.rejects(
    obterEventosAuditoria(BotLog, {}),
    /informe um incidente ou uma correlação/i,
  );
});
