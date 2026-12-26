'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const BotLog = require('../../src/models/BotLog');

function criarLogAuditoria(overrides = {}) {
  return new BotLog({
    tipo: 'info',
    mensagem: '[Anti-Link] Evento de auditoria',
    origem: 'Anti-Link',
    auditoriaAntiLink: {
      incidenteId: 'incidente-teste-001',
      correlacaoId: 'correlacao-teste-001',
      mensagemId: 'wamid-teste-001',
      etapa: 'identidade',
      ator: 'anti-link',
      origemSocket: 'sentinela',
      acao: 'validou-identidade',
      resultado: 'sucesso',
      identidade: {
        estado: 'validada',
        tipoRemetente: 'lid',
        tipoParticipante: 'pn',
        fonteValidacao: 'metadados-grupo',
      },
      ...overrides,
    },
  });
}

test('BotLog aceita eventos Anti-Link com estrutura de auditoria completa', async () => {
  const log = criarLogAuditoria();
  await log.validate();
  assert.equal(log.auditoriaAntiLink.incidenteId, 'incidente-teste-001');
  assert.equal(log.auditoriaAntiLink.origemSocket, 'sentinela');
  assert.equal(log.auditoriaAntiLink.identidade.tipoRemetente, 'lid');
  assert.equal(log.auditoriaAntiLink.identidade.tipoParticipante, 'pn');
});

test('BotLog mantém compatibilidade com logs gerais sem auditoria Anti-Link', async () => {
  const log = new BotLog({ tipo: 'info', mensagem: 'Log geral anterior' });
  await log.validate();
  assert.equal(log.auditoriaAntiLink, undefined);
});

test('BotLog aceita a auditoria de recepção dos sockets com ordem e elegibilidade', async () => {
  const log = criarLogAuditoria({
    etapa: 'recepcao',
    ator: 'sentinela',
    origemSocket: 'sentinela',
    acao: 'recebeu-mensagem',
    resultado: 'iniciado',
    identidade: undefined,
    recepcao: {
      tipoUpsert: 'notify',
      elegivelPorPolitica: true,
      elegivelParaProcessamento: true,
      motivoElegibilidade: 'elegivel',
      payloadDisponivel: true,
      fromMe: false,
      tipoJidConversa: 'g.us',
      idMensagemDisponivel: true,
      correlacaoConfiavel: true,
      ordemRecepcaoProcesso: 14,
      socketPrincipalDisponivel: true,
      receivedAt: new Date('2026-12-26T05:00:00.000Z'),
    },
  });

  await log.validate();
  assert.equal(log.auditoriaAntiLink.recepcao.tipoUpsert, 'notify');
  assert.equal(log.auditoriaAntiLink.recepcao.ordemRecepcaoProcesso, 14);
  assert.equal(log.auditoriaAntiLink.recepcao.socketPrincipalDisponivel, true);
});

test('BotLog valida campos de extração, detecção e configuração do Anti-Link', async () => {
  const log = criarLogAuditoria({
    etapa: 'extracao',
    acao: 'analisou',
    analise: {
      camposTextoExtraidos: ['conversation', 'buttonParamsJson'],
      camposUrlPagamento: ['redirectUrl'],
      quantidadeCamposTexto: 3,
      caracteresExtraidos: 240,
      caracteresNormalizados: 232,
      textoAlterado: true,
      nfkcAlterouTexto: false,
      caracteresFormatacaoInvisivel: 2,
      esquemasObfuscados: 1,
      separadoresDominioObfuscados: 2,
      metadadosPagamentoPresentes: true,
      metadadosPagamentoAnalisados: true,
      providerParamsParseados: true,
      messageParamsParseados: false,
      quantidadeCamposUrlPagamento: 1,
    },
    deteccao: {
      tipo: 'link-pagamento',
      regra: 'anti-link-lista-branca',
      quantidadeSinais: 3,
      indicadores: ['url-detectada', 'formatacao-invisivel-removida'],
      camposAnalisados: ['conversation', 'redirectUrl', 'paymentLinkMetadata'],
      dominiosDetectados: 1,
      dominiosComuns: 1,
      conviteGrupoNativo: false,
      gruposMencionadosExternos: 0,
      linkConviteWhatsApp: false,
      spamMigracaoGrupo: false,
      violacaoAntiLinkGp: false,
      mensagemPagamento: true,
      linkBloqueado: true,
    },
    configuracao: {
      antiLinkAtivo: true,
      antiLinkGpAtivo: false,
      antiLinkMode: 'del',
      antiLinkGpMode: 'ban',
      quantidadeLinksPermitidos: 3,
      origemConfiguracao: 'cache-grupo',
    },
  });

  await log.validate();
  assert.equal(log.auditoriaAntiLink.analise.caracteresFormatacaoInvisivel, 2);
  assert.equal(log.auditoriaAntiLink.deteccao.linkBloqueado, true);
  assert.equal(log.auditoriaAntiLink.configuracao.antiLinkAtivo, true);
});

test('BotLog rejeita etapas, atores e resultados de auditoria desconhecidos', async () => {
  for (const overrides of [
    { etapa: 'filtro-paralelo' },
    { ator: 'sentinela-moderadora' },
    { resultado: 'sucesso-inventado' },
  ]) {
    const log = criarLogAuditoria(overrides);
    await assert.rejects(
      log.validate(),
      /is not a valid enum value|is required/i,
      'Esperava rejeição de enum para os dados: ' + JSON.stringify(overrides)
    );
  }
});

test('BotLog permite à Sentinela apenas observar e encaminhar', async () => {
  const observacao = criarLogAuditoria({
    ator: 'sentinela',
    etapa: 'encaminhamento',
    acao: 'encaminhou',
    origemSocket: 'sentinela',
    identidade: undefined,
  });
  await observacao.validate();

  const tentativaDeModeracao = criarLogAuditoria({
    ator: 'sentinela',
    etapa: 'remocao',
    acao: 'removeu-participante',
    origemSocket: 'sentinela',
    identidade: undefined,
    moderacao: {
      operacao: 'remover-participante',
      estado: 'confirmada',
      confirmadoPeloWhatsapp: true,
    },
  });
  await assert.rejects(tentativaDeModeracao.validate(), /Sentinela não executa|Sentinela só pode registar/i);

  const tentativaDeClassificacao = criarLogAuditoria({
    ator: 'sentinela',
    etapa: 'encaminhamento',
    acao: 'encaminhou',
    origemSocket: 'sentinela',
    deteccao: { tipo: 'url', indicadores: ['url_detectada'] },
    identidade: { estado: 'validada', tipoRemetente: 'lid' },
  });
  await assert.rejects(tentativaDeClassificacao.validate(), /Sentinela encaminha|validação de identidade pertence/i);
});

test('BotLog exige confirmação explícita do WhatsApp antes de confirmar uma remoção', async () => {
  const inconsistente = criarLogAuditoria({
    etapa: 'remocao',
    ator: 'tico-principal',
    acao: 'removeu-participante',
    resultado: 'sucesso',
    moderacao: {
      operacao: 'remover-participante',
      estado: 'confirmada',
      alvoTipo: 'lid',
      confirmadoPeloWhatsapp: false,
    },
  });

  await assert.rejects(inconsistente.validate(), /deve corresponder à confirmação explícita/i);
});

test('BotLog separa resultado da operação e confirmação do WhatsApp', async () => {
  const log = criarLogAuditoria({
    etapa: 'remocao',
    ator: 'tico-principal',
    acao: 'removeu-participante',
    resultado: 'nao-confirmado',
    moderacao: {
      operacao: 'remover-participante',
      estado: 'nao-confirmada',
      alvoTipo: 'lid',
      confirmadoPeloWhatsapp: false,
      codigoResposta: '404',
    },
  });

  await log.validate();
  assert.equal(log.auditoriaAntiLink.resultado, 'nao-confirmado');
  assert.equal(log.auditoriaAntiLink.moderacao.confirmadoPeloWhatsapp, false);
});

test('BotLog mantém as listas de diagnóstico limitadas', async () => {
  const log = criarLogAuditoria({
    tiposMensagem: Array.from({ length: 21 }, (_, index) => 'tipo-' + index),
  });

  await assert.rejects(
    log.validate(),
    /lista de auditoria excede o limite permitido/i
  );
});

test('BotLog não persiste campos arbitrários de conteúdo bruto no bloco Anti-Link', async () => {
  const log = criarLogAuditoria({
    urlOriginal: 'https://example.test/invite?token=nao-guardar',
    conteudoIntegral: 'conteúdo bruto não autorizado',
  });
  await log.validate();
  const audit = log.toObject().auditoriaAntiLink;

  assert.equal(audit.urlOriginal, undefined);
  assert.equal(audit.conteudoIntegral, undefined);
});

test('BotLog cria índices parciais para pesquisar a linha temporal por incidente e correlação', () => {
  const indexes = BotLog.schema.indexes();
  const named = Object.fromEntries(indexes.map(([keys, options]) => [options.name, { keys, options }]).filter(([name]) => name));

  for (const name of [
    'botlog_antilink_incidente_timeline',
    'botlog_antilink_correlacao_timeline',
    'botlog_antilink_etapa_data',
  ]) {
    assert.ok(named[name], 'Índice ausente: ' + name);
    assert.ok(named[name].options.partialFilterExpression);
  }
});


test('BotLog valida tentativas e resultados de exclusão, advertência e fontes de filtros', async () => {
  const log = criarLogAuditoria({
    etapa: 'exclusao',
    ator: 'tico-principal',
    acao: 'excluiu-mensagem',
    resultado: 'sucesso',
    moderacao: {
      operacao: 'excluir-mensagem',
      estado: 'concluida',
      modoSolicitado: 'adv_del',
      modoExecutado: 'adv_del',
      fontesFiltros: ['anti-link', 'content-filters'],
      tentativa: true,
      contingencia: false,
      alvoTipo: 'lid',
      respostaRecebida: true,
      codigoResposta: '200',
      idRespostaHash: 'a'.repeat(32),
    },
  });

  await log.validate();
  assert.equal(log.auditoriaAntiLink.moderacao.modoSolicitado, 'adv_del');
  assert.deepEqual(log.auditoriaAntiLink.moderacao.fontesFiltros, [
    'anti-link',
    'content-filters',
  ]);
  assert.equal(log.auditoriaAntiLink.moderacao.codigoResposta, '200');
});

test('BotLog rejeita remoção marcada como confirmada quando a resposta contradiz o alvo', async () => {
  const log = criarLogAuditoria({
    etapa: 'remocao',
    ator: 'tico-principal',
    acao: 'removeu-participante',
    resultado: 'sucesso',
    moderacao: {
      operacao: 'remover-participante',
      estado: 'confirmada',
      modoSolicitado: 'ban',
      modoExecutado: 'ban',
      tentativa: true,
      alvoTipo: 'lid',
      codigoResposta: '200',
      alvoCorrespondenteResposta: false,
      confirmadoPeloWhatsapp: true,
    },
  });

  await assert.rejects(
    log.validate(),
    /não corresponde à identidade validada/i,
  );
});

test('BotLog distingue fallback tentado de remoção de contingência confirmada', async () => {
  const log = criarLogAuditoria({
    etapa: 'remocao',
    ator: 'tico-principal',
    acao: 'removeu-participante',
    resultado: 'nao-confirmado',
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
      alvoCorrespondenteResposta: false,
      confirmadoPeloWhatsapp: false,
    },
  });

  await log.validate();
  assert.equal(log.auditoriaAntiLink.moderacao.contingencia, true);
  assert.equal(log.auditoriaAntiLink.moderacao.confirmadoPeloWhatsapp, false);
  assert.equal(log.auditoriaAntiLink.moderacao.modoSolicitado, 'adv_del');
  assert.equal(log.auditoriaAntiLink.moderacao.modoExecutado, 'ban');
});
