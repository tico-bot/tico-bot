'use strict';

const { PPPPerfil, PPPAcao, PPPMatch, idsUnicos, idsDoPerfil, temIntersecao, sanitizarTexto, obterMembrosGrupo, membroConfirmado, responder, localizarPerfilDoUsuario } = require('./ppp.shared');
const { enviarPerfilPPP } = require('./ppp.detalhes');

async function handleVerPerfil(sock, msg, jid, senderJid, aliases, args, prefixo='!') {
  if (!jid.endsWith('@g.us')) { await responder(sock, jid, 'Use !verppp no grupo do perfil que deseja consultar.', msg); return; }
  const codigo = String(args || '').trim().split(/\s+/)[0]?.toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(codigo || '')) { await responder(sock, jid, 'Informe o código de oito caracteres. Exemplo: !verppp A1B2C3D4.', msg); return; }
  const autor = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  const alvo = await PPPPerfil.findOne({ grupoId: jid, codigo, ativo: true });
  if (!autor || !alvo || autor.faixaEtaria !== alvo.faixaEtaria || temIntersecao(autor.bloqueados || [], idsDoPerfil(alvo)) || temIntersecao(alvo.bloqueados || [], idsDoPerfil(autor))) { await responder(sock, jid, 'Esse perfil não está disponível para consulta.', msg); return; }
  const membros = await obterMembrosGrupo(sock, jid);
  if (!membroConfirmado(membros, autor) || !membroConfirmado(membros, alvo)) {
    await responder(sock, jid, 'Esse perfil não está disponível para consulta.', msg);
    return;
  }
  await enviarPerfilPPP(sock, jid, alvo, prefixo);
}

async function handleEstatisticas(sock, msg, jid, senderJid, aliases) {
  if (!jid.endsWith('@g.us')) { await responder(sock, jid, 'Use !meuppp no grupo do seu perfil.', msg); return; }
  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) { await responder(sock, jid, 'Você ainda não tem perfil neste grupo.', msg); return; }
  const ids = idsDoPerfil(perfil);
  const recebidos = await Promise.all(['pega','pensa','passa'].map(escolha => PPPAcao.countDocuments({ grupoId: jid, avaliadoJid: { $in: ids }, escolha })));
  const dados = await Promise.all(['pega','pensa','passa'].map(escolha => PPPAcao.countDocuments({ grupoId: jid, escolha, $or: [{ avaliadorJid: { $in: ids } }, { avaliadorAliases: { $in: ids } }] })));
  const matches = await PPPMatch.countDocuments({ grupoId: jid, $or: [{ participanteA: { $in: ids } }, { participanteB: { $in: ids } }] });
  await responder(sock, jid, '*SUAS ESTATÍSTICAS PPP*\n\nInteresses recebidos: *' + recebidos[0] + '*\nDúvidas recebidas: *' + recebidos[1] + '*\nPerfis que passaram: *' + recebidos[2] + '*\n\nSeus PEGA: *' + dados[0] + '*  |  PENSA: *' + dados[1] + '*  |  PASSA: *' + dados[2] + '*\nMatches: *' + matches + '*', msg);
}

async function handleRanking(sock, msg, jid, senderJid, aliases, escolha, titulo) {
  if (!jid.endsWith('@g.us')) { await responder(sock, jid, 'Os rankings são consultados dentro do grupo.', msg); return; }
  const autor = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!autor) { await responder(sock, jid, 'Cadastre seu perfil antes de consultar o ranking.', msg); return; }
  const perfis = await PPPPerfil.find({ grupoId: jid, ativo: true, faixaEtaria: autor.faixaEtaria }).lean();
  const acoes = await PPPAcao.find({ grupoId: jid, escolha }).select('avaliadoJid').lean();
  const contagem = new Map(); for (const acao of acoes) contagem.set(acao.avaliadoJid, (contagem.get(acao.avaliadoJid) || 0) + 1);
  const linhas = perfis.map(perfil => ({ nome: sanitizarTexto(perfil.nome, 32) || 'Participante', total: idsDoPerfil(perfil).reduce((soma,id) => soma + (contagem.get(id) || 0),0) })).filter(item => item.total > 0).sort((a,b) => b.total-a.total || a.nome.localeCompare(b.nome)).slice(0,10).map((item,i) => (i+1) + '. *' + item.nome + '* — ' + item.total);
  await responder(sock, jid, '*RANKING PPP — ' + titulo.toUpperCase() + '*\n\n' + (linhas.length ? linhas.join('\n') : 'Ainda não há resultados para este ranking.') + '\n\nRanking separado por faixa etária. Nenhum número de telefone é exibido.', msg);
}

module.exports = { handleVerPerfil, handleEstatisticas, handleRanking };