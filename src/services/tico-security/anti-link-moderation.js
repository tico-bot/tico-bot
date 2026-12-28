'use strict';

const {
  normalizarTextoParaDeteccaoLinks,
  getLinkTextNormalizationDiagnostics,
  extractMessageTextForLinkDetection,
  getPaymentLinkMetadataDiagnostics,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
} = require('./anti-link-message');
const {
  extrairDominiosDeLinks,
  todosLinksPermitidos,
  isGroupMigrationSpam,
  isPaymentMessageContent,
  contemLinkConviteWhatsApp,
  removerLinksDeGrupoDaAnalise,
} = require('./anti-link-links');
const { matchCmd } = require('../../utils/prefixos');
const { resolveVerifiedGroupParticipantIdentity } = require('../../utils/identity');
const {
  normalizeModerationMode,
  applyModerationConsequence,
  sendModerationNotification,
} = require('./moderation-consequence');

function tipoIdentidadeJid(jid) {
  const domain = String(jid || '').split('@')[1]?.toLowerCase();
  if (domain === 's.whatsapp.net') return 'pn';
  if (domain === 'lid') return 'lid';
  return jid ? 'outro' : 'desconhecido';
}

function sanitizarNomeCampoAuditoria(value) {
  const field = String(value || '').trim();
  if (!field) return 'campo-estruturado-redigido';
  if (/(?:token|secret|password|passwd|credential|authorization|auth|api[_-]?key|private[_-]?key|access[_-]?key|signature)/iu.test(field)) {
    return 'campo-sensivel-redigido';
  }
  return /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(field)
    ? field
    : 'campo-estruturado-redigido';
}

async function resolverParticipante({
  senderJid,
  senderAlternateJids = [],
  getVerifiedGroupParticipant,
  sock,
  jid,
  onIdentityResult = null,
}) {
  const report = details => {
    try { onIdentityResult?.(details); } catch {}
  };

  if (!senderJid) {
    report({ estado: 'nao-resolvida', fonteValidacao: 'nao-resolvido', motivo: 'remetente-ausente' });
    return null;
  }
  if (typeof getVerifiedGroupParticipant !== 'function') {
    report({ estado: 'nao-resolvida', fonteValidacao: 'nao-resolvido', motivo: 'resolucao-de-participante-indisponivel' });
    return null;
  }

  try {
    const participant = await getVerifiedGroupParticipant(
      sock, jid, senderJid, senderAlternateJids,
    );
    if (!participant) {
      report({
        estado: 'nao-resolvida',
        fonteValidacao: 'nao-resolvido',
        motivo: 'participante-nao-resolvido-na-metadata-do-grupo',
      });
      return null;
    }

    const verifiedIdentity = resolveVerifiedGroupParticipantIdentity({
      senderJid,
      senderAlternateJids,
      participant,
    });
    if (!verifiedIdentity) {
      report({
        estado: 'nao-resolvida',
        fonteValidacao: 'nao-resolvido',
        motivo: 'pn-lid-nao-convergem-para-o-mesmo-participante',
      });
      return null;
    }

    report({
      estado: 'validada',
      fonteValidacao: 'metadados-grupo',
      tipoRemetente: tipoIdentidadeJid(senderJid),
      tipoParticipante: tipoIdentidadeJid(verifiedIdentity.participantJid),
      quantidadeIdentidadesAlternativas: senderAlternateJids.length,
      motivo: 'identidade-confirmada-na-metadata-do-grupo',
    });
    return { ...participant, verifiedIdentity };
  } catch {
    report({
      estado: 'nao-resolvida',
      fonteValidacao: 'nao-resolvido',
      motivo: 'erro-na-consulta-de-participantes',
    });
    return null;
  }
}

async function aplicarConsequencia({
  sock,
  msg,
  jid,
  senderJid,
  alternateJids,
  mode,
  filterTitle,
  reason,
  participant = null,
  resolveDisplayName,
  contactNames,
  avisarFalha,
  banOnDeleteFailure = false,
  antiLinkAudit = null,
  auditContext = null,
  filterSources = ['anti-link'],
}) {
  const normalizedMode = normalizeModerationMode(mode);
  const participantJid = participant?.verifiedIdentity?.participantJid ||
    participant?.id ||
    null;
  const mentionJid = participantJid || senderJid || null;
  const nome = mentionJid && typeof resolveDisplayName === 'function'
    ? await resolveDisplayName(mentionJid, sock, contactNames, {
        candidateJids: alternateJids,
        preferredName: participant?.notify || participant?.name,
        fallback: 'participante',
      }).catch(() => 'participante')
    : 'participante';
  const mention = mentionJid ? [mentionJid] : [];

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid,
    mode: normalizedMode,
    participantJid,
    participantAlternateJids: participant?.verifiedIdentity?.participantJids || [],
    warningText: normalizedMode === 'adv_del'
      ? '🚫 A mensagem foi removida pelo ' + filterTitle + '. ' +
        '@' + (mentionJid ? mentionJid.split('@')[0].split(':')[0] : nome) +
        ' recebeu uma advertência automática.' +
        (reason ? '\nMotivo: ' + reason + '.' : '')
      : '⚠️ @' + (mentionJid ? mentionJid.split('@')[0].split(':')[0] : nome) +
        ' recebeu uma advertência automática do *' + filterTitle + '*.' +
        (reason ? '\nMotivo: ' + reason + '.' : ''),
    mentions: mention,
    failureLabel: filterTitle,
    banOnDeleteFailure,
    antiLinkAudit,
    auditContext,
    filterSources,
  });

  const banAttempted = normalizedMode === 'ban' || result.banFallbackAttempted === true;
  if (banAttempted && result.removed) {
    const tag = participantJid
      ? '@' + participantJid.split('@')[0].split(':')[0]
      : nome;
    const texto = result.deleted
      ? '🚫 ' + tag + ' foi removido do grupo pelo ' + filterTitle + '. A mensagem também foi apagada.'
      : '🚫 ' + tag + ' foi removido do grupo pelo ' + filterTitle + ', mas não consegui apagar a mensagem.';
    const notification = await sendModerationNotification({
      send: () => sock.sendMessage(jid, {
        text: texto,
        ...(mention.length ? { mentions: mention } : {}),
      }, { quoted: msg }),
      antiLinkAudit,
      auditContext,
      mode: normalizedMode,
      filterSources,
      participantJid,
      reason: 'notificacao-de-remocao-confirmada',
    });
    if (!notification.sent) {
      console.warn('[AntiLink] Não consegui informar a consequência aplicada:', notification.error?.message || notification.error);
    }
  } else if (banAttempted && !result.removed && typeof avisarFalha === 'function') {
    const notification = await sendModerationNotification({
      send: () => avisarFalha(sock, jid, participantJid || senderJid),
      antiLinkAudit,
      auditContext,
      mode: normalizedMode,
      filterSources,
      participantJid: participantJid || senderJid,
      reason: 'notificacao-de-falha-na-remocao',
    });
    if (!notification.sent) {
      console.warn('[AntiLink] Não consegui informar a falha da consequência:', notification.error?.message || notification.error);
    }
  }
  return result;
}

async function processAntiLinkMessage({
  sock,
  msg,
  content,
  rawMessage = null,
  jid,
  caption,
  senderJid,
  senderAlternateJids = [],
  cfgGrupo = null,
  getCachedGrupoConfig,
  isAdmin,
  getVerifiedGroupParticipant,
  resolveDisplayName,
  contactNames = {},
  isTikTokShopOrInviteLink = () => false,
  isInstagramShopOrInviteLink = () => false,
  avisarFalha,
  deferConsequences = false,
  banOnDeleteFailure = false,
  antiLinkAudit = null,
  auditContext = null,
}) {
  if (!jid?.endsWith('@g.us')) return false;

  const registrarAuditoria = evento => {
    try {
      return antiLinkAudit?.registrarEtapaAntiLink?.({
        contexto: auditContext,
        ...evento,
      }) || false;
    } catch {
      return false;
    }
  };

  const comandosGestaoLinks = [
    'permlink', 'rmpermlink', 'listlinkbranco', 'antilink', 'antilinkgp', 'gimage',
  ];
  // O parser central reconhece os prefixos padrão e o prefixo personalizado do grupo.
  const detectionContent = rawMessage || content;
  const mensagemPagamento = isPaymentMessageContent(detectionContent);
  if (!mensagemPagamento && comandosGestaoLinks.some(comando => matchCmd(caption, comando, jid))) {
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'ignorou',
      resultado: 'ignorado',
      motivo: 'comando-de-gestao-do-anti-link',
    });
    return false;
  }

  const extractionDiagnostics = {};
  const textoInterno = extractMessageTextForLinkDetection(
    detectionContent,
    12000,
    extractionDiagnostics,
  );
  // O mesmo texto pode chegar como legenda e conversation; não analisa a cópia exacta duas vezes.
  const textoBase = [...new Set([caption, textoInterno].filter(Boolean))].join(' ');
  const normalizationMetrics = {};
  const textoDetectavel = normalizarTextoParaDeteccaoLinks(textoBase, normalizationMetrics);
  const normalizationDiagnostics = getLinkTextNormalizationDiagnostics(
    textoBase,
    textoDetectavel,
    normalizationMetrics,
  );
  const dominios = extrairDominiosDeLinks(textoDetectavel);
  const conviteGrupoNativo = hasNativeGroupInviteMessage(detectionContent, jid);
  const gruposMencionadosExternos = extrairGruposMencionadosExternos(detectionContent, jid);
  const linkConviteWhatsApp = contemLinkConviteWhatsApp(textoDetectavel);
  const spamMigracaoGrupo = dominios.length > 0 && isGroupMigrationSpam(textoDetectavel);
  const violacaoAntiLinkGp = conviteGrupoNativo ||
    gruposMencionadosExternos.length > 0 ||
    linkConviteWhatsApp ||
    spamMigracaoGrupo;

  const paymentMetadataDiagnostics = getPaymentLinkMetadataDiagnostics(detectionContent);
  const hasPaymentDiagnosticContext = mensagemPagamento ||
    paymentMetadataDiagnostics.hasPaymentLinkMetadata ||
    paymentMetadataDiagnostics.hasPaymentExtendedMetadata;

  const indicadoresDetectados = [];
  if (dominios.length) indicadoresDetectados.push('url-detectada');
  if (conviteGrupoNativo) indicadoresDetectados.push('convite-nativo-de-grupo');
  if (gruposMencionadosExternos.length) indicadoresDetectados.push('mencao-estruturada-a-outro-grupo');
  if (linkConviteWhatsApp) indicadoresDetectados.push('convite-whatsapp-no-texto');
  if (spamMigracaoGrupo) indicadoresDetectados.push('padrao-de-migracao-de-grupo');
  if (mensagemPagamento) indicadoresDetectados.push('mensagem-de-pagamento');
  if (paymentMetadataDiagnostics.hasPaymentLinkMetadata) indicadoresDetectados.push('paymentLinkMetadata-presente');
  if (paymentMetadataDiagnostics.hasPaymentExtendedMetadata) indicadoresDetectados.push('paymentExtendedMetadata-presente');
  if (normalizationDiagnostics.caracteresFormatacaoInvisivel) indicadoresDetectados.push('formatacao-invisivel-removida');
  if (normalizationDiagnostics.esquemasObfuscados) indicadoresDetectados.push('esquema-http-obfuscado');
  if (normalizationDiagnostics.separadoresDominioObfuscados) indicadoresDetectados.push('separador-de-dominio-obfuscado');

  const tipoDeteccao = conviteGrupoNativo || gruposMencionadosExternos.length || linkConviteWhatsApp
    ? 'convite-grupo'
    : mensagemPagamento && dominios.length
      ? 'link-pagamento'
      : paymentMetadataDiagnostics.urlFieldCount > 0
        ? 'metadado-pagamento'
        : dominios.length
          ? 'url'
          : mensagemPagamento
            ? 'conteudo-estruturado'
            : 'nao-detectado';

  const camposAnalisados = [
    ...(Array.isArray(extractionDiagnostics.camposTextoExtraidos)
      ? extractionDiagnostics.camposTextoExtraidos
      : []),
    ...(Array.isArray(paymentMetadataDiagnostics.urlFieldNames)
      ? paymentMetadataDiagnostics.urlFieldNames.map(sanitizarNomeCampoAuditoria)
      : []),
  ];
  if (caption) camposAnalisados.unshift('caption');
  if (paymentMetadataDiagnostics.hasPaymentLinkMetadata) camposAnalisados.push('paymentLinkMetadata');
  if (paymentMetadataDiagnostics.hasPaymentExtendedMetadata) camposAnalisados.push('paymentExtendedMetadata');

  const analiseAuditoria = {
    camposTextoExtraidos: [...new Set(extractionDiagnostics.camposTextoExtraidos || [])].slice(0, 40),
    camposUrlPagamento: (paymentMetadataDiagnostics.urlFieldNames || [])
      .map(sanitizarNomeCampoAuditoria).slice(0, 40),
    quantidadeCamposTexto: Number(extractionDiagnostics.quantidadeCamposTexto || 0) + (caption ? 1 : 0),
    caracteresExtraidos: Number(extractionDiagnostics.caracteresExtraidos || 0),
    caracteresNormalizados: Math.min(12000, normalizationDiagnostics.caracteresNormalizados),
    textoAlterado: normalizationDiagnostics.textoAlterado,
    nfkcAlterouTexto: normalizationDiagnostics.nfkcAlterouTexto,
    caracteresFormatacaoInvisivel: Math.min(12000, normalizationDiagnostics.caracteresFormatacaoInvisivel),
    esquemasObfuscados: Math.min(100, normalizationDiagnostics.esquemasObfuscados),
    separadoresDominioObfuscados: Math.min(500, normalizationDiagnostics.separadoresDominioObfuscados),
    metadadosPagamentoPresentes: Boolean(
      paymentMetadataDiagnostics.hasPaymentLinkMetadata ||
      paymentMetadataDiagnostics.hasPaymentExtendedMetadata,
    ),
    metadadosPagamentoAnalisados: Boolean(
      paymentMetadataDiagnostics.providerParamsPresent ||
      paymentMetadataDiagnostics.messageParamsPresent,
    ),
    providerParamsParseados: Boolean(paymentMetadataDiagnostics.providerParamsParsed),
    messageParamsParseados: Boolean(paymentMetadataDiagnostics.messageParamsParsed),
    quantidadeCamposUrlPagamento: Number(paymentMetadataDiagnostics.urlFieldCount || 0),
  };

  const deteccaoAuditoria = {
    tipo: tipoDeteccao,
    regra: null,
    quantidadeSinais: indicadoresDetectados.length,
    indicadores: indicadoresDetectados.slice(0, 30),
    camposAnalisados: [...new Set(camposAnalisados)].slice(0, 40),
    dominiosDetectados: Math.min(500, dominios.length),
    conviteGrupoNativo,
    gruposMencionadosExternos: Math.min(500, gruposMencionadosExternos.length),
    linkConviteWhatsApp,
    spamMigracaoGrupo,
    violacaoAntiLinkGp,
    mensagemPagamento,
  };

  registrarAuditoria({
    etapa: 'extracao',
    acao: 'analisou',
    resultado: 'sucesso',
    motivo: 'campos-textuais-e-metadados-analisados',
    analise: analiseAuditoria,
    deteccao: deteccaoAuditoria,
  });

  const houveSinalDetectavel = mensagemPagamento || dominios.length > 0 || violacaoAntiLinkGp;
  registrarAuditoria({
    etapa: 'deteccao',
    acao: houveSinalDetectavel ? 'detectou' : 'analisou',
    resultado: houveSinalDetectavel ? 'sucesso' : 'ignorado',
    motivo: mensagemPagamento
      ? 'mensagem-de-pagamento-detectada'
      : houveSinalDetectavel ? 'sinais-de-link-ou-convite-detectados' : 'nenhum-sinal-de-link-detectado',
    deteccao: deteccaoAuditoria,
    analise: analiseAuditoria,
  });
  const paymentDiagnosticsEnabled =
    String(process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS || '').toLowerCase() === 'true';
  const jidDomain = value => {
    if (typeof value !== 'string' || !value.includes('@')) return 'unknown';
    const domain = value.split('@').pop().toLowerCase();
    return ['s.whatsapp.net', 'lid'].includes(domain) ? domain : 'other';
  };
  const registrarDiagnosticoPagamento = (stage, details = {}) => {
    if (!paymentDiagnosticsEnabled || !hasPaymentDiagnosticContext) return;
    console.info('[AntiLink][payment-diagnostic]', JSON.stringify({
      stage,
      messageTypes: Object.keys(detectionContent || {}).filter(type =>
        type.endsWith('Message') || type === 'conversation'
      ),
      isPaymentMessage: mensagemPagamento,
      detectedDomainCount: dominios.length,
      detectedGroupInvite: linkConviteWhatsApp || conviteGrupoNativo || gruposMencionadosExternos.length > 0,
      senderDomain: jidDomain(senderJid),
      alternateSenderDomains: [...new Set(senderAlternateJids.map(jidDomain))].sort(),
      metadata: paymentMetadataDiagnostics,
      ...details,
    }));
  };
  registrarDiagnosticoPagamento('received_by_anti_link');

  if (!houveSinalDetectavel) {
    registrarDiagnosticoPagamento('ignored_no_detectable_link');
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'decidiu',
      resultado: 'ignorado',
      motivo: 'nenhum-sinal-de-link-ou-convite-detectado',
      deteccao: deteccaoAuditoria,
    });
    return false;
  }

  const origemConfiguracao = cfgGrupo
    ? 'cache-grupo'
    : typeof getCachedGrupoConfig === 'function'
      ? 'consulta-fallback'
      : 'nao-encontrada';
  const cfg = cfgGrupo || (typeof getCachedGrupoConfig === 'function'
    ? await getCachedGrupoConfig(jid)
    : null);
  const antiLinkAtivo = cfg?.antiLink === true;
  const antiLinkGpAtivo = cfg?.antiLinkGp == null
    ? antiLinkAtivo
    : cfg.antiLinkGp === true;
  const configuracaoAuditoria = {
    antiLinkAtivo,
    antiLinkGpAtivo,
    antiLinkMode: cfg?.antiLinkMode || null,
    antiLinkGpMode: cfg?.antiLinkGpMode || null,
    quantidadeLinksPermitidos: Array.isArray(cfg?.linksPermitidos) ? cfg.linksPermitidos.length : 0,
    origemConfiguracao: cfg ? origemConfiguracao : 'nao-encontrada',
  };

  registrarAuditoria({
    etapa: 'configuracao',
    acao: 'analisou',
    resultado: cfg ? 'sucesso' : 'indeterminado',
    motivo: cfg ? 'configuracao-do-grupo-carregada' : 'configuracao-do-grupo-nao-encontrada',
    configuracao: configuracaoAuditoria,
    deteccao: deteccaoAuditoria,
  });

  if (!antiLinkAtivo && !antiLinkGpAtivo) {
    registrarDiagnosticoPagamento('skipped_filters_disabled');
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'ignorou',
      resultado: 'ignorado',
      motivo: 'anti-link-e-anti-link-de-grupos-desativados',
      configuracao: configuracaoAuditoria,
      deteccao: deteccaoAuditoria,
    });
    return false;
  }
  registrarDiagnosticoPagamento('filters_enabled', {
    antiLinkEnabled: antiLinkAtivo,
    antiLinkGroupsEnabled: antiLinkGpAtivo,
  });

  let ehAdmin = true;
  let verificacaoAdmin = 'nao-avaliada';
  if (typeof isAdmin === 'function' && senderJid) {
    try {
      ehAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids);
      verificacaoAdmin = ehAdmin ? 'admin' : 'membro';
    } catch {
      registrarDiagnosticoPagamento('admin_check_failed');
      registrarAuditoria({
        etapa: 'identidade',
        acao: 'validou-identidade',
        resultado: 'falha',
        motivo: 'consulta-de-permissao-de-administrador-falhou',
        identidade: {
          estado: 'nao-resolvida',
          tipoRemetente: tipoIdentidadeJid(senderJid),
          fonteValidacao: 'nao-resolvido',
          verificacaoAdmin: 'falhou',
          quantidadeIdentidadesAlternativas: senderAlternateJids.length,
        },
      });
      registrarAuditoria({
        etapa: 'decisao',
        acao: 'ignorou',
        resultado: 'nao-confirmado',
        motivo: 'moderacao-suspensa-por-falha-na-verificacao-de-administrador',
      });
      return false;
    }
  }

  if (ehAdmin) {
    const semVerificacao = verificacaoAdmin === 'nao-avaliada';
    registrarDiagnosticoPagamento('skipped_group_admin');
    registrarAuditoria({
      etapa: 'identidade',
      acao: 'validou-identidade',
      resultado: semVerificacao ? 'indeterminado' : 'sucesso',
      motivo: semVerificacao
        ? 'remetente-ausente-ou-verificacao-de-admin-indisponivel'
        : 'remetente-identificado-como-administrador',
      identidade: {
        estado: semVerificacao ? 'nao-resolvida' : 'validada',
        tipoRemetente: tipoIdentidadeJid(senderJid),
        tipoParticipante: tipoIdentidadeJid(senderJid),
        fonteValidacao: semVerificacao ? 'nao-resolvido' : 'metadados-grupo',
        papelNoGrupo: semVerificacao ? 'desconhecido' : 'admin',
        verificacaoAdmin,
        quantidadeIdentidadesAlternativas: senderAlternateJids.length,
      },
    });
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'ignorou',
      resultado: 'ignorado',
      motivo: semVerificacao
        ? 'remetente-nao-confirmado; moderacao-suspensa-por-seguranca'
        : 'remetente-administrador-isento-de-moderacao',
    });
    return false;
  }

  // A identidade precisa existir na metadata atual do grupo antes de qualquer punição.
  // PN/LID alternativos só são aceites se convergirem para o mesmo registo do grupo.
  let diagnosticoIdentidade = null;
  const participanteVerificado = await resolverParticipante({
    senderJid,
    senderAlternateJids,
    getVerifiedGroupParticipant,
    sock,
    jid,
    onIdentityResult: details => { diagnosticoIdentidade = details; },
  });
  if (!participanteVerificado) {
    registrarDiagnosticoPagamento('skipped_identity_unverified', {
      alternateIdentityCount: senderAlternateJids.length,
    });
    const identidadeFalha = diagnosticoIdentidade || {
      estado: 'nao-resolvida',
      fonteValidacao: 'nao-resolvido',
      motivo: 'participante-nao-confirmado-na-metadata',
    };
    const estadoIdentidade = identidadeFalha.motivo?.includes('ambigu')
      ? 'ambigua'
      : identidadeFalha.estado || 'nao-resolvida';
    registrarAuditoria({
      etapa: 'identidade',
      acao: 'validou-identidade',
      resultado: estadoIdentidade === 'ambigua' ? 'nao-confirmado' : 'falha',
      motivo: identidadeFalha.motivo || 'identidade-nao-confirmada',
      identidade: {
        estado: estadoIdentidade,
        tipoRemetente: tipoIdentidadeJid(senderJid),
        fonteValidacao: identidadeFalha.fonteValidacao || 'nao-resolvido',
        verificacaoAdmin: verificacaoAdmin,
        quantidadeIdentidadesAlternativas: senderAlternateJids.length,
      },
    });
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'decidiu',
      resultado: 'nao-confirmado',
      motivo: 'moderacao-suspensa-por-identidade-nao-confirmada',
      deteccao: deteccaoAuditoria,
    });
    return false;
  }

  const cargo = String(participanteVerificado.admin || '').toLowerCase();
  const participanteEhAdmin = participanteVerificado.admin === true ||
    participanteVerificado.isAdmin === true ||
    cargo === 'admin' ||
    cargo === 'superadmin';
  registrarDiagnosticoPagamento('identity_verified', {
    participantDomain: jidDomain(participanteVerificado.id),
    participantRole: participanteEhAdmin ? 'admin' : 'member',
    alternateIdentityCount: senderAlternateJids.length,
  });

  registrarAuditoria({
    etapa: 'identidade',
    acao: 'validou-identidade',
    resultado: 'sucesso',
    motivo: participanteEhAdmin
      ? 'identidade-confirmada; participante-e-administrador'
      : 'identidade-pn-lid-confirmada-na-metadata-do-grupo',
    identidade: {
      estado: 'validada',
      tipoRemetente: tipoIdentidadeJid(senderJid),
      tipoParticipante: tipoIdentidadeJid(participanteVerificado.verifiedIdentity.participantJid),
      fonteValidacao: 'metadados-grupo',
      papelNoGrupo: participanteEhAdmin ? 'admin' : 'membro',
      verificacaoAdmin: participanteEhAdmin ? 'admin' : verificacaoAdmin,
      quantidadeIdentidadesAlternativas: senderAlternateJids.length,
    },
  });

  if (participanteEhAdmin) {
    registrarDiagnosticoPagamento('skipped_verified_admin');
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'ignorou',
      resultado: 'ignorado',
      motivo: 'participante-validado-como-administrador-isento-de-moderacao',
      identidade: {
        estado: 'validada',
        tipoRemetente: tipoIdentidadeJid(senderJid),
        tipoParticipante: tipoIdentidadeJid(participanteVerificado.verifiedIdentity.participantJid),
        fonteValidacao: 'metadados-grupo',
        papelNoGrupo: 'admin',
        verificacaoAdmin: 'admin',
        quantidadeIdentidadesAlternativas: senderAlternateJids.length,
      },
    });
    return false;
  }

  // Pagamentos nativos sao proibidos com o Anti-Link comum ligado,
  // mesmo sem URL, independentemente do modo e da lista branca.
  if (mensagemPagamento && antiLinkAtivo) {
    const paymentRule = {
      mode: 'ban',
      filterTitle: 'Anti-Link (pagamento)',
      reason: 'mensagem de pagamento proibida',
      participant: participanteVerificado,
      avisarFalha,
      antiLinkAudit,
      auditContext,
      filterSources: ['anti-link'],
    };
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'decidiu',
      resultado: 'sucesso',
      motivo: 'mensagem-de-pagamento-proibida-banimento-imediato',
      deteccao: {
        ...deteccaoAuditoria,
        regra: 'anti-link-pagamento',
      },
      configuracao: configuracaoAuditoria,
    });
    if (deferConsequences) {
      return [{
        handled: true,
        source: 'anti-link',
        ...paymentRule,
        participantJid: participanteVerificado.verifiedIdentity.participantJid,
        identity: participanteVerificado.verifiedIdentity,
      }];
    }
    await aplicarConsequencia({
      sock, msg, jid, senderJid, alternateJids: senderAlternateJids,
      resolveDisplayName, contactNames, ...paymentRule,
    });
    return true;
  }

  const deferredRequests = [];

  if (violacaoAntiLinkGp && antiLinkGpAtivo) {
    const mode = normalizeModerationMode(cfg?.antiLinkGpMode, 'ban');
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'decidiu',
      resultado: 'sucesso',
      motivo: conviteGrupoNativo
        ? 'violacao-por-convite-nativo-de-outro-grupo'
        : gruposMencionadosExternos.length
          ? 'violacao-por-referencia-estruturada-a-outro-grupo'
          : linkConviteWhatsApp
            ? 'violacao-por-link-de-convite-whatsapp'
            : 'violacao-por-padrao-de-migracao-de-grupo',
      deteccao: {
        ...deteccaoAuditoria,
        regra: 'anti-link-de-grupos',
        linkBloqueado: true,
      },
      configuracao: configuracaoAuditoria,
    });
    if (deferConsequences) {
      deferredRequests.push({
        handled: true,
        source: 'anti-link',
        mode,
        filterTitle: 'Anti-Link de Grupos',
        reason: conviteGrupoNativo
          ? 'convite nativo de outro grupo'
          : gruposMencionadosExternos.length
            ? 'refer?ncia clic?vel a outro grupo'
            : 'divulga??o de convite ou migra??o de grupo',
        participant: participanteVerificado,
        participantJid: participanteVerificado.verifiedIdentity.participantJid,
        identity: participanteVerificado.verifiedIdentity,
        avisarFalha,
        banOnDeleteFailure: banOnDeleteFailure === true,
        antiLinkAudit,
        auditContext,
        filterSources: ['anti-link-grupos'],
      });
    } else {
      await aplicarConsequencia({
        sock,
        msg,
        jid,
        senderJid,
        alternateJids: senderAlternateJids,
        mode,
        filterTitle: 'Anti-Link de Grupos',
        reason: conviteGrupoNativo
          ? 'convite nativo de outro grupo'
        : gruposMencionadosExternos.length
          ? 'referência clicável a outro grupo'
          : 'divulgação de convite ou migração de grupo',
        participant: participanteVerificado,
        resolveDisplayName,
        contactNames,
        avisarFalha,
        banOnDeleteFailure,
        antiLinkAudit,
        auditContext,
        filterSources: ['anti-link-grupos'],
      });
      return true;
    }
  }

  if (!antiLinkAtivo || !dominios.length) {
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'ignorou',
      resultado: 'ignorado',
      motivo: !antiLinkAtivo
        ? 'anti-link-comum-desativado'
        : 'nao-ha-url-comum-para-analisar',
      configuracao: configuracaoAuditoria,
      deteccao: deteccaoAuditoria,
    });
    return deferredRequests.length ? deferredRequests : false;
  }

  // Convites de grupos pertencem ao !antilinkgp. Se esse filtro estiver desligado,
  // esses endereços não são reclassificados como links comuns pelo Anti-Link.
  const textoSemConvites = removerLinksDeGrupoDaAnalise(
    textoDetectavel,
    spamMigracaoGrupo,
  );
  const dominiosComuns = extrairDominiosDeLinks(textoSemConvites);
  if (!dominiosComuns.length) {
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'ignorou',
      resultado: 'ignorado',
      motivo: 'nenhum-link-comum-apos-remover-referencias-de-convite-de-grupo',
      deteccao: {
        ...deteccaoAuditoria,
        dominiosComuns: 0,
        linkBloqueado: false,
      },
      configuracao: configuracaoAuditoria,
    });
    return deferredRequests.length ? deferredRequests : false;
  }

  const linksPermitidos = [
    ...(Array.isArray(cfg?.linksPermitidos) ? cfg.linksPermitidos : []),
    'tiktok.com',
    'instagram.com',
    'ngl.link',
  ];
  const linkBloqueado = isTikTokShopOrInviteLink(textoSemConvites) ||
    isInstagramShopOrInviteLink(textoSemConvites) ||
    !todosLinksPermitidos(textoSemConvites, linksPermitidos);
  const deteccaoLinksComuns = {
    ...deteccaoAuditoria,
    tipo: mensagemPagamento ? 'link-pagamento' : 'url',
    regra: linkBloqueado ? 'anti-link-lista-branca' : 'lista-branca-ou-excecao-permitida',
    dominiosComuns: dominiosComuns.length,
    linkBloqueado,
  };

  if (!linkBloqueado) {
    registrarAuditoria({
      etapa: 'decisao',
      acao: 'decidiu',
      resultado: 'ignorado',
      motivo: 'link-permitido-pela-lista-branca-ou-regra-de-excecao',
      deteccao: deteccaoLinksComuns,
      configuracao: configuracaoAuditoria,
    });
    return deferredRequests.length ? deferredRequests : false;
  }

  const reason = mensagemPagamento
    ? 'link n?o autorizado em mensagem de pagamento'
    : 'link fora da lista branca';
  const mode = normalizeModerationMode(cfg?.antiLinkMode);
  registrarAuditoria({
    etapa: 'decisao',
    acao: 'decidiu',
    resultado: 'sucesso',
    motivo: mensagemPagamento
      ? 'link-nao-autorizado-em-mensagem-de-pagamento'
      : 'link-fora-da-lista-branca',
    deteccao: deteccaoLinksComuns,
    configuracao: configuracaoAuditoria,
  });
  if (deferConsequences) {
    deferredRequests.push({
      handled: true,
      source: 'anti-link',
      mode,
      filterTitle: 'Anti-Link',
      reason,
      participant: participanteVerificado,
      participantJid: participanteVerificado.verifiedIdentity.participantJid,
      identity: participanteVerificado.verifiedIdentity,
      avisarFalha,
      banOnDeleteFailure: banOnDeleteFailure === true,
      antiLinkAudit,
      auditContext,
      filterSources: ['anti-link'],
    });
    return deferredRequests;
  }

  await aplicarConsequencia({
    sock,
    msg,
    jid,
    senderJid,
    alternateJids: senderAlternateJids,
    mode: cfg?.antiLinkMode,
    filterTitle: 'Anti-Link',
    reason: mensagemPagamento
      ? 'link não autorizado em mensagem de pagamento'
      : 'link fora da lista branca',
    participant: participanteVerificado,
    resolveDisplayName,
    contactNames,
    avisarFalha,
    banOnDeleteFailure,
    antiLinkAudit,
    auditContext,
    filterSources: ['anti-link'],
  });
  return true;
}

module.exports = {
  processAntiLinkMessage,
};
