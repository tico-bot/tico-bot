'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const AtividadeSemanal = require('../../models/AtividadeSemanal');
const AtividadeGrupoMembro = require('../../models/AtividadeGrupoMembro');
const {
  getAlternateSenderJids,
  resolveDisplayName,
} = require('../../utils/identity');
const { isAdmin } = require('./helpers');
const {
  obterSemanaAtual,
  META_MENSAGENS_PADRAO,
} = require('../../utils/atividade-semanal');
const {
  decidirRemocaoSemanal,
  listarDecisoesPendentes,
  enviarMenusInterativosPendentes,
} = require('./atividade-semanal.decisao');
const {
  escolherIdentidade,
  identidadesDoParticipante,
  participanteEhAdmin,
  formatarNumero,
  formatarBarra,
  enviarCartao,
  sincronizarMembrosParaAtivacao,
  obterRegistroDoParticipante,
  carregarParticipantesAtuais,
} = require('./atividade-semanal.servico');

const MAX_LINHAS_RANKING = 10;
const MAX_LINHAS_VERIFICACAO = 15;
const ORNAMENTO_ATIVIDADE = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
const MOLDURA_ATIVIDADE_SUPERIOR = '┏┉' + ORNAMENTO_ATIVIDADE + '┉┓';
const MOLDURA_ATIVIDADE_INFERIOR = '┗┉' + ORNAMENTO_ATIVIDADE + '┉┛';
const MOLDURA_ATIVIDADE_ADM_INFERIOR = '┣┉' + ORNAMENTO_ATIVIDADE + '┉┛';

function montarMensagemAtividadeAtivada(meta, totalParticipantes) {
  return [
    '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓',
    '┋✦ ✅ ACTIVIDADE SEMANAL ACTIVADA ✦',
    '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛',
    '┋• A fiscalização semanal foi activada neste grupo.',
    '┋• Meta: ' + formatarNumero(meta) + ' mensagens válidas',
    '┋• Participantes reconhecidos: ' + formatarNumero(totalParticipantes),
    '┋• Tolerância inicial: um ciclo semanal completo.',
    '┋• Fiscalização: domingo, às 20h.',
    '┋',
    '┋• No encerramento semanal, os administradores serão mencionados e decidirão individualmente quem deve ser removido por não atingir a meta.',
    '┋',
    '┋• Anti-Flood rígido activo: seis mensagens em cinco segundos, três repetições exactas em trinta segundos ou mais de quinze figurinhas em dez minutos provocam remoção imediata.',
    '┋• Não há advertência prévia. Administradores são isentos.',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');
}

function montarSecaoAtividade(titulo, linhas) {
  return [
    MOLDURA_ATIVIDADE_SUPERIOR,
    '┋✦ ' + titulo + ' ✦',
    MOLDURA_ATIVIDADE_INFERIOR,
    ...linhas,
  ].join('\n');
}

function montarPainelPendenciasAtividade(prefix, pendencias) {
  const cabecalho = [
    MOLDURA_ATIVIDADE_SUPERIOR,
    '┋✦﹝🛡️ ADM﹞',
    MOLDURA_ATIVIDADE_ADM_INFERIOR,
  ].join('\n');
  const linhasPendentes = pendencias.length
    ? pendencias.slice(0, MAX_LINHAS_VERIFICACAO).map(item =>
      '┋⟡ *' + item.numero + '.* ' + item.nome + ' — *' +
      formatarNumero(item.mensagens) + '/' + formatarNumero(item.meta) + '*',
    )
    : ['┋⟡ Nenhuma decisão pendente.'];

  if (pendencias.length > MAX_LINHAS_VERIFICACAO) {
    linhasPendentes.push('┋⟡ +' + formatarNumero(pendencias.length - MAX_LINHAS_VERIFICACAO));
  }

  const secoes = [
    cabecalho,
    '',
    montarSecaoAtividade('DECISÕES PENDENTES', linhasPendentes),
  ];

  if (pendencias.length) {
    secoes.push(
      '',
      montarSecaoAtividade('COMANDOS', [
        '┋⟡ ' + prefix + 'remover NÚMERO',
        '┋⟡ ' + prefix + 'manter NÚMERO',
      ]),
    );
  }

  return secoes.join('\n');
}

async function enviarPainelPendenciasAtividade(sock, jid, prefix, pendencias, msg) {
  const opcoes = msg ? { quoted: msg } : undefined;
  return sock.sendMessage(
    jid,
    { text: montarPainelPendenciasAtividade(prefix, pendencias) },
    opcoes,
  );
}

function montarPainelComandosAtividade(prefix) {
  const cabecalho = [
    MOLDURA_ATIVIDADE_SUPERIOR,
    '┋✦﹝🛡️ ADM﹞',
    MOLDURA_ATIVIDADE_ADM_INFERIOR,
  ].join('\n');

  return [
    cabecalho,
    '',
    montarSecaoAtividade('CONSULTA', [
      '┋⟡ ' + prefix + 'atividade',
      '┋⟡ ' + prefix + 'atividade semanal',
      '┋⟡ ' + prefix + 'atividade ranking',
    ]),
    '',
    montarSecaoAtividade('ADMINISTRAÇÃO', [
      '┋⟡ ' + prefix + 'atvverificar',
      '┋⟡ ' + prefix + 'atividade on',
      '┋⟡ ' + prefix + 'atividade off',
      '┋⟡ ' + prefix + 'atvmeta 100',
      '┋⟡ ' + prefix + 'atvpendente',
      '┋⟡ ' + prefix + 'remover',
      '┋⟡ ' + prefix + 'manter',
    ]),
  ].join('\n');
}

async function obterNomeParticipante(participante, sock) {
  const identidades = identidadesDoParticipante(participante);
  const identidade = escolherIdentidade(identidades);
  return resolveDisplayName(
    identidade,
    sock,
    {},
    {
      candidateJids: identidades,
      preferredName: participante.notify || participante.name || participante.verifiedName,
      fallback: 'Participante',
    },
  );
}

async function handleAtividade(sock, msg, jid, senderJid, args = '', prefix = '/', contactNames = {}, modoInterface = 'tradicional') {
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) {
    await enviarCartao(sock, jid, '⚠️ ATIVIDADE DO GRUPO', [
      'Este recurso só pode ser utilizado dentro de um grupo.',
    ], msg);
    return;
  }

  const opcoes = String(args || '').trim().split(/\s+/u).filter(Boolean);
  let acao = (opcoes[0] || '').toLowerCase();
  if (acao === 'semanal') acao = '';
  const config = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const ativo = config?.atividadeSemanalAtiva === true;
  const meta = Math.max(1, Number(config?.atividadeMinimaSemanal) || META_MENSAGENS_PADRAO);
  const semana = obterSemanaAtual();

  if (!acao) {
    const identidades = [senderJid, ...getAlternateSenderJids(msg)].filter(Boolean);
    const registro = await obterRegistroDoParticipante(jid, identidades, semana.id);
    const mensagens = Number(registro?.mensagens) || 0;
    const linhas = [
      '┋✧ ESTADO DO SISTEMA ✧',
      '┋• Fiscalização: *' + (ativo ? 'ACTIVA' : 'DESACTIVADA') + '*',
      '┋• Meta semanal: *' + formatarNumero(meta) + ' mensagens*',
      '┋• Anti-Flood: *' + (ativo ? 'ACTIVO — remoção imediata' : 'DESACTIVADO') + '*',
      '┋',
      '┋✧ SUA ACTIVIDADE ✧',
      '┋• Mensagens válidas: *' + formatarNumero(mensagens) + '/' + formatarNumero(meta) + '*',
      '┋• Violações Anti-Flood: *' + formatarNumero(registro?.violacoesAntiFlood) + '*',
      '┋• Progresso: ' + formatarBarra(mensagens, meta),
      '┋• Semana: domingo, 20h → domingo, 20h (Brasília)',
    ];
    if (!ativo) linhas.push('┋', '┋Use *' + prefix + 'atividade on* para activar (administradores).');
    await enviarCartao(sock, jid, '📊 ACTIVIDADE SEMANAL', linhas, msg);
    return;
  }

  if (acao === 'ranking') {
    const { participantes } = await carregarParticipantesAtuais(sock, jid);
    const registros = await AtividadeSemanal.find({ idGrupo: jid, semanaId: semana.id })
      .sort({ mensagens: -1, _id: 1 })
      .limit(100)
      .lean();
    const atuais = new Map();
    for (const participante of participantes) {
      const identidade = escolherIdentidade(identidadesDoParticipante(participante));
      if (identidade) atuais.set(identidade, participante);
    }

    const colocados = registros
      .filter(registro => atuais.has(registro.idWhatsApp))
      .slice(0, MAX_LINHAS_RANKING);
    if (!colocados.length) {
      await enviarCartao(sock, jid, '🏆 RANKING DE ACTIVIDADE', [
        'Ainda não existem mensagens contabilizadas nesta semana.',
      ], msg);
      return;
    }

    const medalhas = ['🥇', '🥈', '🥉'];
    const nomes = await Promise.all(colocados.map(registro => obterNomeParticipante(
      atuais.get(registro.idWhatsApp), sock,
    )));
    const linhas = colocados.map((registro, indice) => {
      const medalha = medalhas[indice] || (String(indice + 1) + '.');
      return '┋' + medalha + ' *' + nomes[indice] + '* — *' + formatarNumero(registro.mensagens) + '* mensagens';
    });
    linhas.push('┋', '┋Meta do grupo: *' + formatarNumero(meta) + ' mensagens por semana*');
    await enviarCartao(sock, jid, '🏆 RANKING DE ACTIVIDADE', linhas, msg);
    return;
  }

  if (['verificar', 'on', 'off', 'meta', 'pendente', 'pendentes', 'remover', 'manter'].includes(acao)) {
    const autorizado = await isAdmin(sock, jid, senderJid, getAlternateSenderJids(msg));
    if (!autorizado) {
      await enviarCartao(sock, jid, '⛔ PERMISSÃO NECESSÁRIA', [
        'Apenas administradores do grupo podem utilizar esta função.',
      ], msg);
      return;
    }
  }

  if (acao === 'remover' || acao === 'manter') {
    const numero = opcoes[1] || '';
    await decidirRemocaoSemanal(sock, jid, numero, acao, senderJid);
    return;
  }

  if (acao === 'pendente' || acao === 'pendentes') {
    const pendencias = await listarDecisoesPendentes(jid);
    await enviarPainelPendenciasAtividade(sock, jid, prefix, pendencias, msg);
    if (modoInterface === 'interativo' && pendencias.length) {
      try {
        await enviarMenusInterativosPendentes(
          sock, jid, pendencias[0].semanaId, pendencias[0].meta, pendencias,
        );
      } catch (error) {
        console.error('[AtividadeSemanal] Falha ao abrir decisões interativas:', error?.message || error);
      }
    }
    return;
  }

  if (acao === 'on') {
    if (!ativo) {
      const resumoAtivacao = await sincronizarMembrosParaAtivacao(sock, jid);
      await GrupoConfig.updateOne(
        { idGrupo: jid },
        { $set: { atividadeSemanalAtiva: true, atividadeMinimaSemanal: meta } },
        { upsert: true },
      );
      try { require('../../router').invalidateGrupoConfigCache(jid); } catch { /* cache expira */ }

      const mensagemAtivacao = montarMensagemAtividadeAtivada(meta, resumoAtivacao.total);
      await sock.sendMessage(
        jid,
        { text: mensagemAtivacao },
        msg ? { quoted: msg } : undefined,
      );
      if (!resumoAtivacao.botAdmin) {
        await enviarCartao(sock, jid, '⚠️ ATENÇÃO — PERMISSÃO DO TICO', [
          'O Tico precisa de ser administrador para executar remoções semanais aprovadas pelos administradores.',
        ], msg);
      }
    } else {
      await enviarCartao(sock, jid, 'ℹ️ ACTIVIDADE SEMANAL', [
        'A fiscalização já está activa neste grupo.',
        '┋• Meta actual: *' + formatarNumero(meta) + ' mensagens por semana*',
      ], msg);
    }
    return;
  }

  if (acao === 'off') {
    if (!ativo) {
      await enviarCartao(sock, jid, 'ℹ️ ACTIVIDADE SEMANAL', [
        'A fiscalização já está desactivada neste grupo.',
      ], msg);
      return;
    }
    await GrupoConfig.updateOne(
      { idGrupo: jid },
      { $set: { atividadeSemanalAtiva: false } },
      { upsert: true },
    );
    try { require('../../router').invalidateGrupoConfigCache(jid); } catch { /* cache expira */ }
    await enviarCartao(sock, jid, '✅ ACTIVIDADE SEMANAL DESACTIVADA', [
      'A contagem histórica foi preservada.',
      '┋• Nenhum participante será removido enquanto a fiscalização estiver desligada.',
    ], msg);
    return;
  }

  if (acao === 'meta') {
    const valor = Number(opcoes[1]);
    if (!Number.isSafeInteger(valor) || valor < 1 || valor > 10_000) {
      await enviarCartao(sock, jid, '⚠️ META SEMANAL INVÁLIDA', [
        'Informe uma quantidade inteira entre *1 e 10.000*.',
        '┋• Exemplo: *' + prefix + 'atvmeta 100*',
      ], msg);
      return;
    }
    await GrupoConfig.updateOne(
      { idGrupo: jid },
      { $set: { atividadeMinimaSemanal: valor } },
      { upsert: true },
    );
    try { require('../../router').invalidateGrupoConfigCache(jid); } catch { /* cache expira */ }
    await enviarCartao(sock, jid, '✅ META SEMANAL ACTUALIZADA', [
      'A nova meta é de *' + formatarNumero(valor) + ' mensagens válidas por semana*.',
      'A alteração não modifica os registos de semanas anteriores.',
    ], msg);
    return;
  }

  if (acao === 'verificar') {
    const { participantes } = await carregarParticipantesAtuais(sock, jid);
    const membroIds = participantes.map(p => escolherIdentidade(identidadesDoParticipante(p))).filter(Boolean);
    const [registros, membros] = await Promise.all([
      AtividadeSemanal.find({
        idGrupo: jid,
        semanaId: semana.id,
        idWhatsApp: { $in: membroIds },
      }).lean(),
      AtividadeGrupoMembro.find({
        idGrupo: jid,
        idWhatsApp: { $in: membroIds },
      }).lean(),
    ]);
    const contagens = new Map(registros.map(item => [item.idWhatsApp, Number(item.mensagens) || 0]));
    const violacoes = new Map(registros.map(item => [item.idWhatsApp, Number(item.violacoesAntiFlood) || 0]));
    const vigencias = new Map(membros.map(item => [item.idWhatsApp, new Date(item.vigenciaDesde).getTime()]));
    const abaixo = [];

    for (const participante of participantes) {
      if (participanteEhAdmin(participante)) continue;
      const identidade = escolherIdentidade(identidadesDoParticipante(participante));
      if (!identidade) continue;
      const quantidade = contagens.get(identidade) || 0;
      const vigencia = vigencias.get(identidade);
      const emTolerancia = !Number.isFinite(vigencia) || vigencia > semana.inicio.getTime();
      if (!emTolerancia && quantidade >= meta) continue;
      const nome = await obterNomeParticipante(participante, sock);
      abaixo.push({
        nome,
        quantidade,
        violacoes: violacoes.get(identidade) || 0,
        estado: emTolerancia ? '🕒 primeiro ciclo' : '⚠️ abaixo da meta',
      });
    }

    if (!abaixo.length) {
      await enviarCartao(sock, jid, '✅ VERIFICAÇÃO DE ACTIVIDADE', [
        'Todos os participantes elegíveis alcançaram a meta até ao momento.',
      ], msg);
      return;
    }

    const linhas = abaixo.slice(0, MAX_LINHAS_VERIFICACAO).map(item =>
      '┋• *' + item.nome + '* — *' + formatarNumero(item.quantidade) + '/' + formatarNumero(meta) + '* · Anti-Flood: *' + formatarNumero(item.violacoes) + '*',
    );
    linhas.push('┋', ...abaixo.slice(0, MAX_LINHAS_VERIFICACAO).map(item => '┋  ' + item.estado));
    if (abaixo.length > MAX_LINHAS_VERIFICACAO) {
      linhas.push('┋', '┋E mais *' + (abaixo.length - MAX_LINHAS_VERIFICACAO) + '* participante(s).');
    }
    linhas.push('┋', '┋Esta consulta é informativa. No encerramento do ciclo, o Tico pedirá a decisão dos administradores; a remoção exige aprovação explícita.');
    await enviarCartao(sock, jid, '📋 VERIFICAÇÃO DE ACTIVIDADE', linhas, msg);
    return;
  }

  const opcoesMenu = msg ? { quoted: msg } : undefined;
  await sock.sendMessage(
    jid,
    { text: montarPainelComandosAtividade(prefix) },
    opcoesMenu,
  );
}

async function handleAtividadeSeguro(...args) {
  try {
    return await handleAtividade(...args);
  } catch (error) {
    console.error('[AtividadeSemanal] Falha ao executar comando:', error?.stack || error);
    const [sock, msg, jid] = args;
    try {
      await enviarCartao(sock, jid, '⚠️ ACTIVIDADE INDISPONÍVEL', [
        'Não foi possível consultar ou actualizar a actividade semanal agora.',
        'Tente novamente dentro de alguns instantes.',
      ], msg);
    } catch (sendError) {
      console.error('[AtividadeSemanal] Também falhou o envio do aviso:', sendError?.message || sendError);
    }
  }
}

module.exports = {
  handleAtividade: handleAtividadeSeguro,
  montarMensagemAtividadeAtivada,
  montarPainelPendenciasAtividade,
  montarPainelComandosAtividade,
};
