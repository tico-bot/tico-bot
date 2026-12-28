'use strict';

const crypto = require('node:crypto');
const AtividadeSemanal = require('../../models/AtividadeSemanal');
const AtividadeGrupoMembro = require('../../models/AtividadeGrupoMembro');
const GrupoConfig = require('../../models/GrupoConfig');
const ExtraState = require('../../models/ExtraState');
const {
  normalizarJidUsuario,
  getParticipantJids,
} = require('../../utils/identity');
const { getGroupMetadataCached, isAdmin } = require('./helpers');
const {
  obterSemanaAtual,
  extrairMensagemAtividade,
  avaliarAntiFloodAtividade,
} = require('../../utils/atividade-semanal');
const { avaliarResultadoRemocaoGrupo } = require('../../utils/group-rate-limits');
const { verifiedAliasesByTarget } = require('../../utils/groups/participant-operation-result');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');

const locksContagem = new Map();
const acoesAntiFlood = new Map();
const COOLDOWN_ACAO_ANTI_FLOOD_MS = 30_000;

function escolherIdentidade(candidatos = []) {
  const identidades = [...new Set(
    candidatos
      .filter(valor => typeof valor === 'string' && valor.includes('@'))
      .map(normalizarJidUsuario)
      .filter(Boolean),
  )];
  return identidades.find(valor => valor.endsWith('@s.whatsapp.net'))
    || identidades.find(valor => valor.endsWith('@lid'))
    || identidades[0]
    || null;
}

function identidadesDoParticipante(participante) {
  return getParticipantJids(participante);
}

function participanteEhAdmin(participante) {
  const cargo = String(participante?.admin || '').toLowerCase();
  return participante?.admin === true ||
    participante?.isAdmin === true ||
    cargo === 'admin' ||
    cargo === 'superadmin';
}

function formatarNumero(valor) {
  return Math.max(0, Number(valor) || 0).toLocaleString('pt-BR');
}

function formatarBarra(valor, meta, largura = 10) {
  const preenchido = Math.min(largura, Math.floor((Math.max(0, valor) / Math.max(1, meta)) * largura));
  return '█'.repeat(preenchido) + '░'.repeat(largura - preenchido);
}

const MOLDURA_CARTAO_ATIVIDADE_SUPERIOR = '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓';
const MOLDURA_CARTAO_ATIVIDADE_INFERIOR = '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛';

function montarCartao(titulo, linhas) {
  const corpo = (Array.isArray(linhas) ? linhas : [linhas]).map(linha =>
    String(linha ?? '').replace(/^┋/u, ''),
  );
  const cartao = formatarCartaoTicoOrnamentado(titulo, corpo).split('\n');
  cartao[0] = MOLDURA_CARTAO_ATIVIDADE_SUPERIOR;
  cartao[2] = MOLDURA_CARTAO_ATIVIDADE_INFERIOR;
  return cartao.join('\n');
}

async function enviarCartao(sock, jid, titulo, linhas, msg = null) {
  const opcoes = msg ? { quoted: msg } : undefined;
  return sock.sendMessage(jid, { text: montarCartao(titulo, linhas) }, opcoes);
}

async function executarComLock(chave, tarefa) {
  const anterior = locksContagem.get(chave) || Promise.resolve();
  let liberar;
  const atual = new Promise(resolve => { liberar = resolve; });
  locksContagem.set(chave, atual);
  await anterior.catch(() => {});

  try {
    return await tarefa();
  } finally {
    liberar();
    if (locksContagem.get(chave) === atual) locksContagem.delete(chave);
  }
}

function descreverMotivoAntiFlood(motivo) {
  const descricoes = {
    volume: 'envio de seis ou mais mensagens em cinco segundos',
    repeticao: 'envio da mesma mensagem três vezes em trinta segundos',
    figurinhas: 'envio de mais de quinze figurinhas em dez minutos',
  };
  return descricoes[motivo] || 'comportamento de flood';
}

function reservarAcaoAntiFlood(chave, agora) {
  for (const [id, expiracao] of acoesAntiFlood) {
    if (expiracao <= agora) acoesAntiFlood.delete(id);
  }
  const bloqueadoAte = acoesAntiFlood.get(chave) || 0;
  if (agora < bloqueadoAte) return false;
  acoesAntiFlood.set(chave, agora + COOLDOWN_ACAO_ANTI_FLOOD_MS);
  return true;
}

async function obterRegistroMembroAtividade(idGrupo, identidade, nome, agora) {
  let membro = await AtividadeGrupoMembro.findOne({ idGrupo, idWhatsApp: identidade })
    .select('+eventosRecentes').lean();
  if (membro) return membro;

  await AtividadeGrupoMembro.updateOne(
    { idGrupo, idWhatsApp: identidade },
    { $setOnInsert: { nome: nome || null, vigenciaDesde: agora, eventosRecentes: [] } },
    { upsert: true },
  );
  membro = await AtividadeGrupoMembro.findOne({ idGrupo, idWhatsApp: identidade })
    .select('+eventosRecentes').lean();
  return membro;
}

async function contabilizarMensagemSemanal(idGrupo, identidade, semana, nome, violacao = false) {
  const inc = violacao ? { violacoesAntiFlood: 1 } : { mensagens: 1 };
  return AtividadeSemanal.findOneAndUpdate(
    { idGrupo, idWhatsApp: identidade, semanaId: semana.id },
    {
      $inc: inc,
      $set: { nome: nome || null },
      $setOnInsert: { semanaInicio: semana.inicio, semanaFim: semana.fim },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
}

async function executarRemocaoAntiFlood({ sock, jid, senderJid, alternateJids, author, motivo, quantidade }) {
  let metadata;
  try {
    metadata = await getGroupMetadataCached(sock, jid, true);
  } catch (error) {
    console.error('[AtividadeAntiFlood] Não foi possível confirmar os participantes:', error?.message || error);
    return { removido: false, motivoFalha: 'metadata_indisponivel' };
  }

  const identidadesAutor = new Set([senderJid, ...alternateJids].map(normalizarJidUsuario).filter(Boolean));
  const participante = (metadata?.participants || []).find(item =>
    identidadesDoParticipante(item).map(normalizarJidUsuario).some(id => identidadesAutor.has(id)),
  );
  if (!participante) return { removido: false, motivoFalha: 'participante_nao_confirmado' };

  // Confirma novamente o cargo usando metadata actualizada. Um admin nunca é expulso.
  const autorAdmin = participanteEhAdmin(participante) || await isAdmin(
    sock, jid, senderJid, alternateJids, { forceRefresh: false },
  );
  const donoGrupo = normalizarJidUsuario(metadata.owner);
  if (autorAdmin || (donoGrupo && identidadesAutor.has(donoGrupo))) {
    return { removido: false, ignorado: 'administrador' };
  }

  const chaveAcao = [jid, escolherIdentidade([senderJid, ...alternateJids])].join('|');
  if (!reservarAcaoAntiFlood(chaveAcao, Date.now())) {
    return { removido: false, acaoRepetida: true };
  }

  const botIdentidades = new Set([sock.user?.id, sock.user?.lid].map(normalizarJidUsuario).filter(Boolean));
  const botParticipante = (metadata?.participants || []).find(item =>
    identidadesDoParticipante(item).map(normalizarJidUsuario).some(id => botIdentidades.has(id)),
  );
  if (!participanteEhAdmin(botParticipante)) {
    return { removido: false, motivoFalha: 'tico_sem_administrador' };
  }

  const jidsAutor = identidadesDoParticipante(participante);
  const alvo = jidsAutor.find(id => id.endsWith('@s.whatsapp.net'))
    || alternateJids.find(id => typeof id === 'string' && id.endsWith('@s.whatsapp.net'))
    || senderJid;

  try {
    const resposta = await sock.groupParticipantsUpdate(jid, [alvo], 'remove');
    const resultado = avaliarResultadoRemocaoGrupo(resposta, alvo, normalizarJidUsuario, verifiedAliasesByTarget(metadata, [alvo]).get(alvo) || []);
    return resultado.confirmado
      ? { removido: true }
      : { removido: false, motivoFalha: 'whatsapp_status_' + (resultado.status ?? 'desconhecido') };
  } catch (error) {
    console.error('[AtividadeAntiFlood] Erro ao remover participante:', error?.message || error);
    return { removido: false, motivoFalha: 'erro_whatsapp' };
  }
}

async function processarMensagemAtividade({
  sock,
  jid,
  senderJid,
  alternateJids = [],
  content,
  author = null,
  enabled = true,
  now = new Date(),
}) {
  if (!enabled || typeof jid !== 'string' || !jid.endsWith('@g.us') || !senderJid) return null;

  const mensagem = extrairMensagemAtividade(content);
  if (!mensagem.contabilizavel) return null;

  const identidade = escolherIdentidade([senderJid, ...alternateJids]);
  if (!identidade) return null;

  const semana = obterSemanaAtual(now);
  const chaveLock = [jid, identidade].join('|');

  return executarComLock(chaveLock, async () => {
    const membro = await obterRegistroMembroAtividade(jid, identidade, author, now);
    const avaliacaoAntiFlood = avaliarAntiFloodAtividade(membro?.eventosRecentes, mensagem, now.getTime());
    const filtroMembro = { idGrupo: jid, idWhatsApp: identidade };

    if (avaliacaoAntiFlood.violacao) {
      const resultado = await executarRemocaoAntiFlood({
        sock, jid, senderJid, alternateJids, author,
        motivo: avaliacaoAntiFlood.motivo, quantidade: avaliacaoAntiFlood.quantidade,
      });

      // Cargo ou identidade não confirmados: não aplicar punição por inferência.
      if (resultado.acaoRepetida) {
        return { violacao: true, motivo: avaliacaoAntiFlood.motivo, removido: false, acaoRepetida: true };
      }
      if (resultado.ignorado === 'administrador' ||
          resultado.motivoFalha === 'metadata_indisponivel' ||
          resultado.motivoFalha === 'participante_nao_confirmado') {
        await AtividadeGrupoMembro.updateOne(filtroMembro, { $set: { eventosRecentes: [] } });
        const registroAdmin = await contabilizarMensagemSemanal(jid, identidade, semana, author, false);
        return { violacao: false, contabilizada: true, mensagens: registroAdmin?.mensagens ?? 0 };
      }

      await AtividadeGrupoMembro.updateOne(
        filtroMembro,
        {
          $set: {
            nome: author || membro?.nome || null,
            eventosRecentes: avaliacaoAntiFlood.eventos,
            ultimaViolacaoAntiFlood: now,
          },
          $inc: { antiFloodViolacoes: 1 },
        },
      );
      await contabilizarMensagemSemanal(jid, identidade, semana, author, true);

      const descricao = descreverMotivoAntiFlood(avaliacaoAntiFlood.motivo);
      if (resultado.removido) {
        await enviarCartao(sock, jid, '🚫 ANTI-FLOOD — REMOÇÃO IMEDIATA', [
          'Participante: *' + String(author || 'Participante').slice(0, 60) + '*',
          'Motivo confirmado: *' + descricao + '*.',
          '┋• Mensagem que atingiu o limite não foi contabilizada na actividade semanal.',
          '┋• Ação aplicada sem advertência prévia.',
        ]);
      } else {
        const textoFalha = resultado.motivoFalha === 'tico_sem_administrador'
          ? 'O Tico precisa ser administrador para remover o participante.'
          : 'O WhatsApp não confirmou a remoção. Os administradores devem verificar o caso manualmente.';
        await enviarCartao(sock, jid, '⚠️ ANTI-FLOOD — AÇÃO NÃO CONCLUÍDA', [
          'Participante: *' + String(author || 'Participante').slice(0, 60) + '*',
          'Motivo detectado: *' + descricao + '*.',
          textoFalha,
        ]);
      }

      return { violacao: true, motivo: avaliacaoAntiFlood.motivo, removido: resultado.removido };
    }

    await AtividadeGrupoMembro.updateOne(
      filtroMembro,
      {
        $set: {
          nome: author || membro?.nome || null,
          eventosRecentes: avaliacaoAntiFlood.eventos,
        },
      },
    );

    const atualizado = await contabilizarMensagemSemanal(jid, identidade, semana, author, false);
    return {
      violacao: false,
      contabilizada: true,
      mensagens: atualizado?.mensagens ?? 0,
      semanaId: semana.id,
    };
  });
}

async function criarOuActualizarMembro(idGrupo, identidades, nome, vigenciaDesde = new Date()) {
  const identidade = escolherIdentidade(identidades);
  if (!identidade) return null;

  return AtividadeGrupoMembro.findOneAndUpdate(
    { idGrupo, idWhatsApp: identidade },
    { $set: { nome: nome || null, vigenciaDesde } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
}

async function registrarEntradaGrupo(idGrupo, participante) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) return null;
  const config = await GrupoConfig.findOne({ idGrupo }).select('atividadeSemanalAtiva').lean();
  if (config?.atividadeSemanalAtiva !== true) return null;

  const nome = typeof participante === 'object'
    ? participante.notify || participante.name || participante.verifiedName || null
    : null;
  return criarOuActualizarMembro(idGrupo, identidadesDoParticipante(participante), nome, new Date());
}

async function registrarSaidaGrupo(idGrupo, participantes = []) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) return;
  const identidades = [...new Set(
    participantes.flatMap(identidadesDoParticipante).map(normalizarJidUsuario).filter(Boolean),
  )];
  if (!identidades.length) return;
  await AtividadeGrupoMembro.deleteMany({ idGrupo, idWhatsApp: { $in: identidades } });
}

async function sincronizarMembrosParaAtivacao(sock, idGrupo) {
  const metadata = await getGroupMetadataCached(sock, idGrupo, true);
  const participantes = Array.isArray(metadata?.participants) ? metadata.participants : [];
  if (!participantes.length) {
    throw new Error('Não foi possível confirmar a lista actual de participantes do grupo.');
  }

  const agora = new Date();
  const operacoes = participantes.map(participante => {
    const identidade = escolherIdentidade(identidadesDoParticipante(participante));
    if (!identidade) return null;
    return {
      updateOne: {
        filter: { idGrupo, idWhatsApp: identidade },
        update: {
          $set: {
            nome: participante.notify || participante.name || participante.verifiedName || null,
            vigenciaDesde: agora,
            eventosRecentes: [],
          },
        },
        upsert: true,
      },
    };
  }).filter(Boolean);

  if (operacoes.length) await AtividadeGrupoMembro.bulkWrite(operacoes, { ordered: false });

  const botIdentidades = [sock.user?.id, sock.user?.lid].map(normalizarJidUsuario).filter(Boolean);
  const botParticipante = participantes.find(participante =>
    identidadesDoParticipante(participante).map(normalizarJidUsuario).some(id => botIdentidades.includes(id)),
  );
  return { total: participantes.length, botAdmin: participanteEhAdmin(botParticipante) };
}

async function obterRegistroDoParticipante(idGrupo, identidades, semanaId) {
  const ids = [...new Set(identidades.map(normalizarJidUsuario).filter(Boolean))];
  if (!ids.length) return null;
  return AtividadeSemanal.findOne({
    idGrupo,
    semanaId,
    idWhatsApp: { $in: ids },
  }).lean();
}

async function carregarParticipantesAtuais(sock, idGrupo) {
  const metadata = await getGroupMetadataCached(sock, idGrupo, true);
  const participantes = Array.isArray(metadata?.participants) ? metadata.participants : [];
  if (!participantes.length) throw new Error('Não consegui consultar os participantes actuais do grupo.');
  return { metadata, participantes };
}

async function limparGrupoAtividade(idGrupo) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) return;
  const hashGrupo = crypto.createHash('sha256').update(idGrupo).digest('hex').slice(0, 24);
  const prefixoEstado = 'atividade_semanal:' + hashGrupo + ':';
  await Promise.all([
    AtividadeSemanal.deleteMany({ idGrupo }),
    AtividadeGrupoMembro.deleteMany({ idGrupo }),
    ExtraState.deleteMany({ _id: { $regex: '^' + prefixoEstado } }),
  ]);
}

module.exports = {
  escolherIdentidade,
  identidadesDoParticipante,
  participanteEhAdmin,
  formatarNumero,
  formatarBarra,
  montarCartao,
  enviarCartao,
  processarMensagemAtividade,
  criarOuActualizarMembro,
  registrarEntradaGrupo,
  registrarSaidaGrupo,
  sincronizarMembrosParaAtivacao,
  obterRegistroDoParticipante,
  carregarParticipantesAtuais,
  limparGrupoAtividade,
};
