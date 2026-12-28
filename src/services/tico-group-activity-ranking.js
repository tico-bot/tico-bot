'use strict';

const CarteiraGrupo = require('../models/CarteiraGrupo');
const { normalizarJidUsuario, getParticipantJids, resolveIdentityMappings } = require('../utils/identity');
const { listGroupActivityCounters, agruparAtividadesPorIdentidade, normalizarContagemAtividade } = require('../utils/group-activity');
const { calcularTotalAcumulado } = require('../utils/message-count');

function identidadeEhDeUsuario(id) {
  return typeof id === 'string' &&
    (id.endsWith('@s.whatsapp.net') || id.endsWith('@c.us') || id.endsWith('@lid'));
}

function canonizarIdentidadeAtividade(id, mapeamentos) {
  const normalizado = normalizarJidUsuario(id) || id;
  return agruparAtividadesPorIdentidade([[normalizado, { messages: 1 }]], mapeamentos)[0]?.[0] || normalizado;
}

/** A mesma fonte do ranking web; o histórico local só detalha os tipos de atividade. */
async function obterRankingAtividadeGrupo(sock, jid, activityCount) {
  const contadoresDoGrupo = listGroupActivityCounters(activityCount, jid, normalizarJidUsuario)
    .filter(([id]) => identidadeEhDeUsuario(id));
  const [metadata, carteiras] = await Promise.all([
    sock.groupMetadata(jid),
    CarteiraGrupo.find({ idGrupo: jid }).select('idWhatsApp idGrupo mensagens').lean(),
  ]);
  if (!Array.isArray(metadata?.participants)) throw new Error('Não foi possível confirmar os participantes atuais do grupo.');
  if (global._groupMetadataCache instanceof Map) global._groupMetadataCache.set(jid, { meta: metadata, fetchedAt: Date.now() });
  const participantesAtivos = metadata.participants;
  const idsAtivos = [...new Set(participantesAtivos.flatMap(getParticipantJids).map(normalizarJidUsuario).filter(Boolean))];
  const identidadesBusca = [...new Set([...idsAtivos, ...contadoresDoGrupo.map(([id]) => id),
    ...carteiras.map(c => normalizarJidUsuario(c.idWhatsApp))].filter(identidadeEhDeUsuario))];
  const mapeamentosSalvos = await resolveIdentityMappings(identidadesBusca);
  const mapeamentosDaMetadata = participantesAtivos.flatMap(participante => {
    const ids = getParticipantJids(participante);
    const lids = ids.filter(id => id.endsWith('@lid')), pns = ids.filter(id => id.endsWith('@s.whatsapp.net'));
    return lids.length === 1 && pns.length === 1 ? [{ lid: lids[0], pn: pns[0] }] : [];
  });
  const mapeamentos = [...mapeamentosSalvos, ...mapeamentosDaMetadata];
  const canonical = id => canonizarIdentidadeAtividade(id, mapeamentos);
  const identidadesAtivas = new Set(idsAtivos.map(canonical));
  const porIdentidade = new Map();
  for (const carteira of carteiras) {
    if (carteira.idGrupo !== jid || !identidadeEhDeUsuario(carteira.idWhatsApp)) continue;
    const id = canonical(carteira.idWhatsApp);
    if (!identidadesAtivas.has(id)) continue;
    if (!porIdentidade.has(id)) porIdentidade.set(id, []);
    porIdentidade.get(id).push(carteira);
  }
  const atividades = new Map(agruparAtividadesPorIdentidade(
    contadoresDoGrupo.filter(([id]) => identidadesAtivas.has(canonical(id))), mapeamentos,
  ));
  const entradas = [...new Set([...porIdentidade.keys(), ...atividades.keys()])].map(idWhatsApp => {
    const contagens = atividades.get(idWhatsApp) || { ...normalizarContagemAtividade(), total: 0 };
    const mensagens = calcularTotalAcumulado({ carteiras: porIdentidade.get(idWhatsApp), campo: 'mensagens' });
    return { idWhatsApp, mensagens, contagens, total: Number(contagens.total) || 0 };
  }).filter(item => item.mensagens > 0 || item.total > 0)
    .sort((a, b) => b.mensagens - a.mensagens || b.total - a.total || a.idWhatsApp.localeCompare(b.idWhatsApp));
  return { entradas, mapeamentos, canonical };
}

module.exports = { obterRankingAtividadeGrupo };
