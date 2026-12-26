'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  classificarJid,
  criarContextoAuditoria,
  extrairTiposMensagem,
  createAntiLinkAuditLogger,
} = require('../../src/services/tico-security/anti-link-audit');

function createMessage({
  group = 'grupo@g.us',
  id = 'mensagem-001',
  message = {
    ephemeralMessage: {
      message: {
        conversation: 'conteúdo confidencial que não deve ser guardado',
        messageContextInfo: { deviceListMetadataVersion: 2 },
      },
    },
  },
} = {}) {
  return {
    key: { remoteJid: group, id, participant: '12345@lid', fromMe: false },
    message,
  };
}

test('classifica JID e extrai apenas nomes de estruturas da mensagem', () => {
  assert.equal(classificarJid('grupo@g.us'), 'g.us');
  assert.equal(classificarJid('12345@lid'), 'lid');
  assert.equal(classificarJid('5511999999999@s.whatsapp.net'), 's.whatsapp.net');

  const types = extrairTiposMensagem(createMessage());
  assert.ok(types.includes('ephemeralMessage'));
  assert.ok(types.includes('conversation'));
  assert.ok(types.includes('messageContextInfo'));
  assert.ok(!types.includes('conteúdo confidencial que não deve ser guardado'));
});

test('gera a mesma correlação para a mesma mensagem recebida pelos dois sockets', () => {
  const message = createMessage();
  const first = criarContextoAuditoria(message, () => new Date('2026-12-26T05:00:00.000Z'));
  const second = criarContextoAuditoria(message, () => new Date('2026-12-26T05:00:01.000Z'));

  assert.equal(first.incidenteId, second.incidenteId);
  assert.equal(first.correlacaoId, second.correlacaoId);
  assert.equal(first.correlacaoConfiavel, true);
  assert.equal(first.mensagemId, 'mensagem-001');
  assert.notEqual(first.recebidoEm.getTime(), second.recebidoEm.getTime());
});

test('mensagens fora de grupos não entram na auditoria e mensagens sem ID ficam sem correlação fiável', () => {
  assert.equal(criarContextoAuditoria(createMessage({ group: 'privado@s.whatsapp.net' })), null);

  const first = criarContextoAuditoria(createMessage({ id: null }));
  const second = criarContextoAuditoria(createMessage({ id: null }));

  assert.equal(first.correlacaoConfiavel, false);
  assert.equal(first.mensagemId, null);
  assert.notEqual(first.correlacaoId, second.correlacaoId);
});

test('regista as recepções dos dois sockets com o mesmo incidente e sem conteúdo bruto', () => {
  const records = [];
  const audit = createAntiLinkAuditLogger({
    BotLog: {
      db: { readyState: 1 },
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    now: () => new Date('2026-12-26T05:00:00.000Z'),
    logger: { warn() {} },
    enabled: true,
  });
  const message = createMessage();

  const primary = audit.registrarRecepcaoSocket({
    origemSocket: 'tico-principal',
    tipoUpsert: 'notify',
    message,
    elegivelPorPolitica: true,
    elegivelParaProcessamento: true,
    motivoElegibilidade: 'elegivel',
  });
  const sentinel = audit.registrarRecepcaoSocket({
    origemSocket: 'sentinela',
    tipoUpsert: 'notify',
    message,
    elegivelPorPolitica: true,
    elegivelParaProcessamento: true,
    motivoElegibilidade: 'elegivel',
    socketPrincipalDisponivel: true,
  });

  assert.equal(records.length, 2);
  assert.equal(primary.incidenteId, sentinel.incidenteId);
  assert.equal(records[0].auditoriaAntiLink.origemSocket, 'tico-principal');
  assert.equal(records[1].auditoriaAntiLink.origemSocket, 'sentinela');
  assert.equal(records[0].auditoriaAntiLink.recepcao.tipoUpsert, 'notify');
  assert.equal(records[0].auditoriaAntiLink.recepcao.ordemRecepcaoProcesso, 1);
  assert.equal(records[1].auditoriaAntiLink.recepcao.ordemRecepcaoProcesso, 2);
  assert.equal(records[0].auditoriaAntiLink.recepcao.elegivelParaProcessamento, true);
  assert.equal(records[1].auditoriaAntiLink.recepcao.socketPrincipalDisponivel, true);
  assert.deepEqual(records[0].auditoriaAntiLink.tiposMensagem, [
    'ephemeralMessage',
    'conversation',
    'messageContextInfo',
  ]);
  assert.doesNotMatch(JSON.stringify(records), /conteúdo confidencial/);
  assert.doesNotMatch(JSON.stringify(records), /participant/);
});

test('regista append como não elegível e o encaminhamento exclusivo da Sentinela', () => {
  const records = [];
  const audit = createAntiLinkAuditLogger({
    BotLog: {
      db: { readyState: 1 },
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    logger: { warn() {} },
    enabled: true,
  });

  const context = audit.registrarRecepcaoSocket({
    origemSocket: 'sentinela',
    tipoUpsert: 'append',
    message: createMessage(),
    elegivelPorPolitica: false,
    elegivelParaProcessamento: false,
    motivoElegibilidade: 'upsert-nao-notify',
    socketPrincipalDisponivel: true,
  });
  audit.registrarEncaminhamento({
    contexto: context,
    sucesso: true,
    motivo: 'roteador-concluiu',
  });

  assert.equal(records.length, 2);
  assert.equal(records[0].auditoriaAntiLink.resultado, 'ignorado');
  assert.equal(records[0].auditoriaAntiLink.recepcao.tipoUpsert, 'append');
  assert.equal(records[1].auditoriaAntiLink.ator, 'sentinela');
  assert.equal(records[1].auditoriaAntiLink.etapa, 'encaminhamento');
  assert.equal(records[1].auditoriaAntiLink.acao, 'encaminhou');
  assert.equal(records[1].auditoriaAntiLink.resultado, 'sucesso');
  assert.ok(records[1].timestamp >= records[0].timestamp);
});

test('regista etapas internas do Anti-Link com a origem original do socket', () => {
  const records = [];
  const audit = createAntiLinkAuditLogger({
    BotLog: {
      db: { readyState: 1 },
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    logger: { warn() {} },
    enabled: true,
  });
  const context = audit.registrarRecepcaoSocket({
    origemSocket: 'sentinela',
    tipoUpsert: 'notify',
    message: createMessage(),
    elegivelPorPolitica: true,
    elegivelParaProcessamento: true,
  });

  audit.registrarEtapaAntiLink({
    contexto: context,
    etapa: 'deteccao',
    acao: 'detectou',
    resultado: 'sucesso',
    motivo: 'sinais-de-link-ou-convite-detectados',
    deteccao: {
      tipo: 'link-pagamento',
      regra: 'anti-link-lista-branca',
      quantidadeSinais: 2,
      indicadores: ['url-detectada', 'metadado-pagamento-presente'],
      dominiosDetectados: 1,
      mensagemPagamento: true,
      linkBloqueado: true,
    },
    analise: {
      camposTextoExtraidos: ['extendedTextMessage', 'url-metadata-pagamento'],
      caracteresFormatacaoInvisivel: 1,
      providerParamsParseados: true,
      quantidadeCamposUrlPagamento: 1,
    },
  });

  assert.equal(records.length, 2);
  const detection = records[1].auditoriaAntiLink;
  assert.equal(detection.ator, 'anti-link');
  assert.equal(detection.origemSocket, 'sentinela');
  assert.equal(detection.etapa, 'deteccao');
  assert.equal(detection.deteccao.tipo, 'link-pagamento');
  assert.equal(detection.analise.providerParamsParseados, true);
  assert.equal(detection.mensagemId, 'mensagem-001');
  assert.equal(audit.isEnabled(), true);
});

test('auditoria permanece desligada por padrão e aceita activação temporária', () => {
  const records = [];
  const audit = createAntiLinkAuditLogger({
    BotLog: {
      db: { readyState: 1 },
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    logger: { warn() {} },
  });

  assert.equal(audit.isEnabled(), false);
  assert.equal(audit.registrarRecepcaoSocket({
    origemSocket: 'tico-principal',
    tipoUpsert: 'notify',
    message: createMessage(),
  }), null);
  assert.equal(records.length, 0);

  assert.equal(audit.setEnabled(true), true);
  assert.equal(audit.isEnabled(), true);
  assert.ok(audit.registrarRecepcaoSocket({
    origemSocket: 'tico-principal',
    tipoUpsert: 'notify',
    message: createMessage(),
    elegivelPorPolitica: true,
    elegivelParaProcessamento: true,
  }));
  assert.equal(records.length, 1);
});


test('regista consequências executadas pelo Tico principal mantendo a origem da mensagem', () => {
  const records = [];
  const audit = createAntiLinkAuditLogger({
    BotLog: {
      db: { readyState: 1 },
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    logger: { warn() {} },
    enabled: true,
  });
  const context = {
    ...criarContextoAuditoria(createMessage()),
    origemSocket: 'sentinela',
  };

  audit.registrarModeracao({
    contexto: context,
    etapa: 'remocao',
    acao: 'removeu-participante',
    resultado: 'nao-confirmado',
    motivo: 'resposta-nao-confirmou-remocao-do-alvo',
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
  });

  assert.equal(records.length, 1);
  assert.equal(records[0].auditoriaAntiLink.ator, 'tico-principal');
  assert.equal(records[0].auditoriaAntiLink.origemSocket, 'sentinela');
  assert.equal(records[0].auditoriaAntiLink.etapa, 'remocao');
  assert.equal(records[0].auditoriaAntiLink.moderacao.confirmadoPeloWhatsapp, false);
  assert.doesNotMatch(JSON.stringify(records), /12345@lid/);
});
