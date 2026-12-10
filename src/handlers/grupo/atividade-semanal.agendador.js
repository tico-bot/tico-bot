'use strict';

const crypto = require('node:crypto');
const GrupoConfig = require('../../models/GrupoConfig');
const AtividadeSemanal = require('../../models/AtividadeSemanal');
const AtividadeGrupoMembro = require('../../models/AtividadeGrupoMembro');
const ExtraState = require('../../models/ExtraState');
const { normalizarJidUsuario } = require('../../utils/identity');
const { obterSemanaAnterior, META_MENSAGENS_PADRAO } = require('../../utils/atividade-semanal');
const {
  escolherIdentidade,
  identidadesDoParticipante,
  participanteEhAdmin,
  formatarNumero,
  enviarCartao,
  criarOuActualizarMembro,
  carregarParticipantesAtuais,
} = require('./atividade-semanal.servico');
const { enviarPedidoDecisao } = require('./atividade-semanal.decisao');

const INTERVALO_AGENDADOR_MS = 60_000;
const INTERVALO_RETENTATIVA_MS = 60 * 60_000;

let timerFiscalizacao = null;
let socketFiscalizacao = null;
let fiscalizacaoEmExecucao = false;

function criarChaveFiscalizacao(idGrupo, semanaId) {
  const hashGrupo = crypto.createHash('sha256').update(String(idGrupo)).digest('hex').slice(0, 24);
  return 'atividade_semanal:' + hashGrupo + ':' + semanaId;
}

async function notificarOuRetomarDecisao(sock, idGrupo, semana, chaveEstado, valorAnterior, metadata = null) {
  const agora = new Date();
  try {
    const dadosGrupo = metadata
      ? { metadata }
      : await carregarParticipantesAtuais(sock, idGrupo);
    await enviarPedidoDecisao(
      sock,
      idGrupo,
      dadosGrupo.metadata,
      semana.id,
      valorAnterior.meta,
      valorAnterior.pendencias,
      valorAnterior.modoInterface || 'tradicional',
    );
    await ExtraState.updateOne(
      { _id: chaveEstado },
      { $set: { value: { ...valorAnterior, status: 'aguardando_decisao', notificadoEm: agora, retryAt: null } } },
    );
    return { aguardandoDecisao: true, pendentes: valorAnterior.pendencias.length };
  } catch (error) {
    await ExtraState.updateOne(
      { _id: chaveEstado },
      { $set: { value: { ...valorAnterior, status: 'notificacao_pendente', retryAt: new Date(agora.getTime() + INTERVALO_RETENTATIVA_MS) } } },
    );
    console.error('[AtividadeSemanal] Falha ao enviar pedido de decisão:', error?.message || error);
    return { erroAviso: true, pendentes: valorAnterior.pendencias.length };
  }
}

async function verificarFiscalizacao(sock, idGrupo, semana) {
  const chaveEstado = criarChaveFiscalizacao(idGrupo, semana.id);
  const estadoAnterior = await ExtraState.findById(chaveEstado).lean();
  const valorAnterior = estadoAnterior?.value || {};
  if (['concluido', 'sem_dados', 'aguardando_decisao'].includes(valorAnterior.status)) {
    return { ignorado: true };
  }

  const revisaoActiva = await ExtraState.findOne({
    _id: { $ne: chaveEstado },
    'value.idGrupo': idGrupo,
    'value.status': { $in: ['aguardando_decisao', 'notificacao_pendente'] },
  }).lean();
  if (revisaoActiva) return { aguardandoOutraRevisao: true };

  const agora = new Date();
  const retryAt = valorAnterior.retryAt ? new Date(valorAnterior.retryAt).getTime() : 0;
  if (Number.isFinite(retryAt) && retryAt > agora.getTime()) return { ignorado: true };

  // Se o processo cair depois de guardar a numeração, o aviso é reenviado sem a alterar.
  if (valorAnterior.status === 'notificacao_pendente' && Array.isArray(valorAnterior.pendencias)) {
    return notificarOuRetomarDecisao(sock, idGrupo, semana, chaveEstado, valorAnterior);
  }

  await ExtraState.updateOne(
    { _id: chaveEstado },
    { $set: { value: { semanaId: semana.id, status: 'processando', iniciadoEm: agora } } },
    { upsert: true },
  );

  try {
    const { metadata, participantes } = await carregarParticipantesAtuais(sock, idGrupo);
    const botIdentidades = [sock.user?.id, sock.user?.lid]
      .map(normalizarJidUsuario).filter(Boolean);
    const ownerIdentidades = [metadata?.owner].map(normalizarJidUsuario).filter(Boolean);

    const idsAtuais = participantes.map(p => escolherIdentidade(identidadesDoParticipante(p))).filter(Boolean);
    const [registros, membros] = await Promise.all([
      AtividadeSemanal.find({ idGrupo, semanaId: semana.id }).lean(),
      AtividadeGrupoMembro.find({ idGrupo, idWhatsApp: { $in: idsAtuais } }).lean(),
    ]);
    const contagens = new Map(registros.map(item => [item.idWhatsApp, Number(item.mensagens) || 0]));
    const vigencias = new Map(membros.map(item => [item.idWhatsApp, new Date(item.vigenciaDesde).getTime()]));
    const config = await GrupoConfig.findOne({ idGrupo }).select('atividadeMinimaSemanal modoInterface').lean();
    const meta = Math.max(1, Number(config?.atividadeMinimaSemanal) || META_MENSAGENS_PADRAO);

    // Sem registos da semana, não se pode confundir falha de captura com inactividade.
    if (!registros.length) {
      const mensagemSemDados = [
        '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓',
        '┋✦ ⚠️ FISCALIZAÇÃO SEM DADOS ✦',
        '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛',
        '┋• Não existem registos de actividade para a semana encerrada.',
        '┋• Nenhuma solicitação de remoção foi criada.',
        '┋• Verifique se o Tico esteve ligado e com acesso ao grupo durante o período.',
        '┋• A fiscalização deste ciclo foi encerrada por segurança.',
        '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      ].join('\n');
      await sock.sendMessage(idGrupo, { text: mensagemSemDados });
      await ExtraState.updateOne(
        { _id: chaveEstado },
        { $set: { value: { semanaId: semana.id, status: 'sem_dados', concluidoEm: new Date() } } },
      );
      return { semDados: true };
    }

    let emTolerancia = 0;
    let elegiveis = 0;
    const abaixoDaMeta = [];

    for (const participante of participantes) {
      if (participanteEhAdmin(participante)) continue;
      const identidades = identidadesDoParticipante(participante);
      const identidade = escolherIdentidade(identidades);
      const identidadesNormalizadas = identidades.map(normalizarJidUsuario).filter(Boolean);
      if (!identidade ||
          botIdentidades.includes(identidade) ||
          identidadesNormalizadas.some(id => ownerIdentidades.includes(id))) continue;

      const vigencia = vigencias.get(identidade);
      if (!Number.isFinite(vigencia)) {
        await criarOuActualizarMembro(
          idGrupo,
          identidades,
          participante.notify || participante.name || participante.verifiedName || null,
          agora,
        );
        emTolerancia += 1;
        continue;
      }
      if (vigencia > semana.inicio.getTime()) {
        emTolerancia += 1;
        continue;
      }

      elegiveis += 1;
      const quantidade = contagens.get(identidade) || 0;
      if (quantidade >= meta) continue;

      abaixoDaMeta.push({
        numero: abaixoDaMeta.length + 1,
        idWhatsApp: identidade,
        identidades: identidadesNormalizadas,
        nome: String(participante.notify || participante.name || participante.verifiedName || identidade).slice(0, 60),
        mensagens: quantidade,
        meta,
        status: 'pendente',
        criadoEm: agora,
      });
    }

    if (!abaixoDaMeta.length) {
      await enviarCartao(sock, idGrupo, '✅ FISCALIZAÇÃO SEMANAL CONCLUÍDA', [
        'A semana *' + semana.id + '* foi encerrada.',
        '┋• Meta mínima: *' + formatarNumero(meta) + ' mensagens válidas*',
        '┋• Participantes elegíveis: *' + formatarNumero(elegiveis) + '*',
        '┋• Em primeiro ciclo de tolerância: *' + formatarNumero(emTolerancia) + '*',
        'Todos os participantes elegíveis alcançaram a meta.',
        '┋• Nenhuma decisão de remoção é necessária.',
      ]);
      await ExtraState.updateOne(
        { _id: chaveEstado },
        { $set: { value: { semanaId: semana.id, status: 'concluido', concluidoEm: new Date() } } },
      );
      return { abaixoDaMeta: 0, emTolerancia, elegiveis };
    }

    const estadoDecisao = {
      idGrupo,
      semanaId: semana.id,
      meta,
      elegiveis,
      emTolerancia,
      status: 'notificacao_pendente',
      modoInterface: config?.modoInterface === 'interativo' ? 'interativo' : 'tradicional',
      solicitadoEm: agora,
      pendencias: abaixoDaMeta,
    };
    // A lista numerada é persistida antes do aviso para sobreviver a reinícios do processo.
    await ExtraState.updateOne(
      { _id: chaveEstado },
      { $set: { value: estadoDecisao } },
      { upsert: true },
    );
    return notificarOuRetomarDecisao(sock, idGrupo, semana, chaveEstado, estadoDecisao, metadata);
  } catch (error) {
    console.error('[AtividadeSemanal] Erro na fiscalização do grupo ' + idGrupo + ':', error?.stack || error);
    await ExtraState.updateOne(
      { _id: chaveEstado },
      { $set: { value: { semanaId: semana.id, status: 'erro', retryAt: new Date(Date.now() + INTERVALO_RETENTATIVA_MS) } } },
    );
    return { erro: error?.message || 'falha desconhecida' };
  }
}

async function executarCicloFiscalizacao(sock, agora = new Date()) {
  if (fiscalizacaoEmExecucao || !sock?.user) return;
  fiscalizacaoEmExecucao = true;
  try {
    const semanaConcluida = obterSemanaAnterior(agora);
    const grupos = await GrupoConfig.find({
      atividadeSemanalAtiva: true,
    }).select('idGrupo').lean();

    for (const grupo of grupos) {
      if (!grupo?.idGrupo) continue;
      await verificarFiscalizacao(sock, grupo.idGrupo, semanaConcluida);
    }
  } catch (error) {
    console.error('[AtividadeSemanal] Erro no ciclo de fiscalização:', error?.stack || error);
  } finally {
    fiscalizacaoEmExecucao = false;
  }
}

function iniciarAgendadorAtividade(sock) {
  if (sock) socketFiscalizacao = sock;
  if (timerFiscalizacao) return;
  timerFiscalizacao = setInterval(() => {
    executarCicloFiscalizacao(socketFiscalizacao).catch(error => {
      console.error('[AtividadeSemanal] Falha no agendador:', error?.message || error);
    });
  }, INTERVALO_AGENDADOR_MS);
  timerFiscalizacao.unref?.();
  executarCicloFiscalizacao(socketFiscalizacao).catch(error => {
    console.error('[AtividadeSemanal] Falha na execução inicial:', error?.message || error);
  });
  console.log('[AtividadeSemanal] Revisão semanal de actividade iniciada.');
}

function pararAgendadorAtividade() {
  if (timerFiscalizacao) clearInterval(timerFiscalizacao);
  timerFiscalizacao = null;
  socketFiscalizacao = null;
}

module.exports = {
  iniciarAgendadorAtividade,
  pararAgendadorAtividade,
  executarCicloFiscalizacao,
  verificarFiscalizacao,
};