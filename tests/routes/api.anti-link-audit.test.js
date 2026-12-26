'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'anti-link-audit-api-test-secret-with-sufficient-length';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../../src/models/Usuario');
const BotLog = require('../../src/models/BotLog');
const apiRouter = require('../../src/routes/api');

const adminJid = '5511999999999@s.whatsapp.net';
const grupo = '120363000000000001@g.us';
const incidenteId = 'al-' + 'a'.repeat(61);
const correlacaoId = 'wa-' + 'b'.repeat(64);
const token = jwt.sign({
  idWhatsApp: adminJid,
  tokenVersion: 4,
  tokenType: 'admin-session',
  role: 'admin',
  sessionId: 'anti-link-audit-session',
}, process.env.JWT_SECRET, { expiresIn: '5m' });

const originals = {
  usuarioFindOne: Usuario.findOne,
  botLogReadyState: BotLog.db.readyState,
  botLogAggregate: BotLog.aggregate,
  botLogFind: BotLog.find,
  botLogCountDocuments: BotLog.countDocuments,
};

let server;
let baseUrl;
let aggregateCalls;
let findCalls;

function makeAuditLog(id, step, result = 'sucesso', extras = {}) {
  return {
    _id: String(id).padStart(24, '0'),
    grupo,
    timestamp: new Date('2026-12-26T05:00:0' + id + '.000Z'),
    conteudoIntegral: 'conteúdo privado que nunca deve aparecer',
    auditoriaAntiLink: {
      incidenteId,
      correlacaoId,
      mensagemId: 'wamid-admin-audit-' + id,
      etapa: step,
      ator: step === 'recepcao' ? 'sentinela' : 'tico-principal',
      origemSocket: 'sentinela',
      acao: step === 'recepcao' ? 'recebeu-mensagem' : 'decidiu',
      resultado: result,
      motivo: 'evento de teste',
      tiposMensagem: ['conversation'],
      remetenteJid: '5511999999999@s.whatsapp.net',
      conteudoOriginal: 'não retornar',
      ...extras,
    },
  };
}

test.before(async () => {
  aggregateCalls = [];
  findCalls = [];

  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => ({
      idWhatsApp: adminJid,
      role: 'admin',
      tokenVersion: 4,
      banido: false,
    }),
  });
  BotLog.db.readyState = 1;
  BotLog.aggregate = async pipeline => {
    aggregateCalls.push(pipeline);
    if (pipeline.some(stage => stage.$count)) return [{ total: 1 }];
    return [{
      incidenteId,
      correlacaoId,
      mensagemId: 'wamid-admin-audit-2',
      grupo,
      primeiroEvento: new Date('2026-12-26T05:00:00.000Z'),
      ultimoEvento: new Date('2026-12-26T05:00:02.000Z'),
      quantidadeEventos: 3,
      etapas: ['recepcao', 'decisao', 'remocao'],
      origensSocket: ['sentinela'],
      ultimo: {
        etapa: 'remocao',
        ator: 'tico-principal',
        origemSocket: 'sentinela',
        acao: 'removeu-participante',
        resultado: 'nao-confirmado',
        motivo: 'resposta incompatível',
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
        },
      },
    }];
  };
  const timeline = [
    makeAuditLog('3', 'remocao', 'nao-confirmado', {
      moderacao: {
        operacao: 'remover-participante',
        estado: 'nao-confirmada',
        alvoTipo: 'lid',
        confirmadoPeloWhatsapp: false,
      },
    }),
    makeAuditLog('2', 'decisao'),
    makeAuditLog('1', 'recepcao', 'iniciado'),
  ];
  BotLog.find = filter => {
    const call = { filter };
    findCalls.push(call);
    return {
      select(value) { call.projection = value; return this; },
      sort(value) { call.sort = value; return this; },
      limit(value) { call.limit = value; return this; },
      lean: async () => {
        let events = timeline;
        if (call.filter.$and) {
          const cursorFilter = call.filter.$and[1];
          const before = cursorFilter.$or[0].timestamp.$lt.getTime();
          const sameTime = cursorFilter.$or[1].timestamp.getTime();
          const beforeId = String(cursorFilter.$or[1]._id.$lt);
          events = timeline.filter(event => {
            const time = event.timestamp.getTime();
            return time < before || (time === sameTime && event._id < beforeId);
          });
        }
        return events.slice(0, call.limit);
      },
    };
  };
  BotLog.countDocuments = async filter => {
    const findFilter = findCalls.at(-1).filter;
    assert.deepEqual(filter, findFilter.$and?.[0] || findFilter);
    return 3;
  };

  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/api';
});

test.after(async () => {
  Usuario.findOne = originals.usuarioFindOne;
  BotLog.db.readyState = originals.botLogReadyState;
  BotLog.aggregate = originals.botLogAggregate;
  BotLog.find = originals.botLogFind;
  BotLog.countDocuments = originals.botLogCountDocuments;
  if (server) await new Promise(resolve => server.close(resolve));
});

function url(path) {
  return baseUrl + path;
}
function headers(withToken = true) {
  return withToken ? { Authorization: 'Bearer ' + token } : {};
}

test('endpoints de auditoria exigem uma sessão administrativa válida', async () => {
  const paths = [
    '/admin/anti-link-audit/incidentes',
    '/admin/anti-link-audit/incidentes/' + incidenteId,
    '/admin/anti-link-audit/correlacao/' + correlacaoId,
  ];
  for (const path of paths) {
    const response = await fetch(url(path));
    assert.equal(response.status, 401, path);
  }
  assert.equal(aggregateCalls.length, 0);
  assert.equal(findCalls.length, 0);
});

test('lista incidentes com filtros e paginação através da sessão administrativa', async () => {
  const response = await fetch(url(
    '/admin/anti-link-audit/incidentes?pagina=1&limite=20&etapa=remocao&origemSocket=sentinela'
  ), { headers: headers() });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
  const data = await response.json();
  assert.equal(data.total, 1);
  assert.equal(data.pagina, 1);
  assert.equal(data.limite, 20);
  assert.equal(data.incidentes[0].incidenteId, incidenteId);
  assert.equal(data.incidentes[0].ultimo.resultado, 'nao-confirmado');
  assert.equal(data.incidentes[0].ultimo.moderacao.confirmadoPeloWhatsapp, false);
  assert.equal(aggregateCalls.length, 2);
  assert.equal(aggregateCalls[0][0].$match['auditoriaAntiLink.etapa'], 'remocao');
  assert.equal(aggregateCalls[0][0].$match['auditoriaAntiLink.origemSocket'], 'sentinela');
});

test('consulta a linha temporal por incidente e devolve eventos cronológicos sanitizados', async () => {
  const response = await fetch(url('/admin/anti-link-audit/incidentes/' + incidenteId + '?limite=10'), {
    headers: headers(),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.incidenteId, incidenteId);
  assert.equal(data.total, 3);
  assert.equal(data.eventos.length, 3);
  assert.deepEqual(data.eventos.map(event => event.etapa), ['recepcao', 'decisao', 'remocao']);
  assert.equal(data.eventos[2].moderacao.confirmadoPeloWhatsapp, false);
  assert.equal(data.eventos[0].remetenteJid, undefined);
  assert.equal(data.eventos[0].conteudoOriginal, undefined);
  assert.equal(JSON.stringify(data).includes('conteúdo privado'), false);
  assert.equal(JSON.stringify(data).includes('5511999999999@s.whatsapp.net'), false);
  assert.equal(findCalls.at(-1).filter['auditoriaAntiLink.incidenteId'], incidenteId);
  assert.equal(findCalls.at(-1).projection, 'timestamp grupo auditoriaAntiLink');
});

test('pagina a linha temporal por cursor e valida a fronteira de eventos no endpoint', async () => {
  const first = await fetch(url('/admin/anti-link-audit/incidentes/' + incidenteId + '?limite=1'), {
    headers: headers(),
  });
  assert.equal(first.status, 200);
  const firstData = await first.json();
  assert.equal(firstData.eventos.length, 1);
  assert.equal(firstData.eventos[0].etapa, 'remocao');
  assert.equal(firstData.temMaisAntigos, true);
  assert.match(firstData.proximoCursor, /^[0-9a-z]{1,10}_[a-f0-9]{24}$/u);

  const second = await fetch(url(
    '/admin/anti-link-audit/incidentes/' + incidenteId +
    '?limite=1&cursor=' + encodeURIComponent(firstData.proximoCursor)
  ), { headers: headers() });
  assert.equal(second.status, 200);
  const secondData = await second.json();
  assert.equal(secondData.eventos.length, 1);
  assert.equal(secondData.eventos[0].etapa, 'decisao');
  assert.equal(findCalls.at(-1).filter.$and[0]['auditoriaAntiLink.incidenteId'], incidenteId);
  assert.ok(findCalls.at(-1).filter.$and[1].$or);
});

test('consulta a mesma linha temporal pela correlação partilhada dos sockets', async () => {
  const response = await fetch(url('/admin/anti-link-audit/correlacao/' + correlacaoId), {
    headers: headers(),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.correlacaoId, correlacaoId);
  assert.equal(data.total, 3);
  assert.equal(findCalls.at(-1).filter['auditoriaAntiLink.correlacaoId'], correlacaoId);
});

test('rejeita filtros e identificadores inválidos antes de consultar MongoDB', async () => {
  const beforeAggregates = aggregateCalls.length;
  const beforeFinds = findCalls.length;
  const badFilter = await fetch(url('/admin/anti-link-audit/incidentes?etapa=forjar-consulta'), {
    headers: headers(),
  });
  const badIncident = await fetch(url('/admin/anti-link-audit/incidentes/invalid'), {
    headers: headers(),
  });
  const badTimeline = await fetch(url('/admin/anti-link-audit/correlacao/not-a-correlation?limite=9999'), {
    headers: headers(),
  });
  const badCursor = await fetch(url('/admin/anti-link-audit/incidentes/' + incidenteId + '?cursor=malicioso'), {
    headers: headers(),
  });

  assert.equal(badFilter.status, 400);
  assert.equal(badIncident.status, 400);
  assert.equal(badTimeline.status, 400);
  assert.equal(badCursor.status, 400);
  assert.equal(aggregateCalls.length, beforeAggregates);
  assert.equal(findCalls.length, beforeFinds);
});

test('devolve 503 quando MongoDB está indisponível sem consultar a colecção', async () => {
  const beforeAggregates = aggregateCalls.length;
  const beforeFinds = findCalls.length;
  BotLog.db.readyState = 0;
  try {
    const response = await fetch(url('/admin/anti-link-audit/incidentes'), {
      headers: headers(),
    });
    assert.equal(response.status, 503);
  } finally {
    BotLog.db.readyState = 1;
  }
  assert.equal(aggregateCalls.length, beforeAggregates);
  assert.equal(findCalls.length, beforeFinds);
});
