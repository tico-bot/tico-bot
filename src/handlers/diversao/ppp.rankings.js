'use strict';

const {
  PPPPerfil, PPPAcao, PPPMatch, idsUnicos, idsDoPerfil, temIntersecao,
  sanitizarTexto, obterMembrosGrupo, membroConfirmado, responder,
  localizarPerfilDoUsuario,
} = require('./ppp.shared');
const { enviarPerfilPPP } = require('./ppp.detalhes');

async function handleVerPerfil(sock, msg, jid, senderJid, aliases, args, prefixo = '!') {
  if (!jid.endsWith('@g.us')) {
    await responder(sock, jid, 'Use !verppp no grupo onde participa da rede PPP.', msg);
    return;
  }
  const codigo = String(args || '').trim().split(/\s+/)[0]?.toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(codigo || '')) {
    await responder(sock, jid, 'Informe o código de oito caracteres. Exemplo: !verppp A1B2C3D4.', msg);
    return;
  }
  const autor = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true });
  if (!autor || !alvo || autor.faixaEtaria !== alvo.faixaEtaria ||
      temIntersecao(autor.bloqueados || [], idsDoPerfil(alvo)) ||
      temIntersecao(alvo.bloqueados || [], idsDoPerfil(autor))) {
    await responder(sock, jid, 'Esse perfil não está disponível para consulta.', msg);
    return;
  }

  try {
    const membrosAutor = await obterMembrosGrupo(sock, jid);
    const membrosAlvo = alvo.grupoId === jid ? membrosAutor : await obterMembrosGrupo(sock, alvo.grupoId);
    if (!membroConfirmado(membrosAutor, autor) || !membroConfirmado(membrosAlvo, alvo)) {
      await responder(sock, jid, 'Esse perfil não está disponível para consulta.', msg);
      return;
    }
  } catch {
    await responder(sock, jid, 'Esse perfil não está disponível na rede neste momento.', msg);
    return;
  }
  await enviarPerfilPPP(sock, jid, alvo, prefixo);
}

async function handleEstatisticas(sock, msg, jid, senderJid, aliases) {
  if (!jid.endsWith('@g.us')) {
    await responder(sock, jid, 'Use !meuppp no grupo onde seu perfil está cadastrado.', msg);
    return;
  }
  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) {
    await responder(sock, jid, 'Você ainda não tem perfil neste grupo.', msg);
    return;
  }
  const recebidos = await Promise.all(['pega', 'pensa', 'passa'].map(escolha =>
    PPPAcao.countDocuments({ perfilCodigo: perfil.codigo, escolha })
  ));
  const dados = await Promise.all(['pega', 'pensa', 'passa'].map(escolha =>
    PPPAcao.countDocuments({ avaliadorPerfilCodigo: perfil.codigo, escolha })
  ));
  const matches = await PPPMatch.countDocuments({
    $or: [{ codigoA: perfil.codigo }, { codigoB: perfil.codigo }],
  });
  await responder(sock, jid,
    '*SUAS ESTATÍSTICAS PPP*\n\nInteresses recebidos: *' + recebidos[0] +
    '*\nDúvidas recebidas: *' + recebidos[1] + '*\nPerfis que passaram: *' + recebidos[2] +
    '*\n\nSeus PEGA: *' + dados[0] + '*  |  PENSA: *' + dados[1] +
    '*  |  PASSA: *' + dados[2] + '*\nMatches: *' + matches + '*',
    msg);
}

async function handleRanking(sock, msg, jid, senderJid, aliases, escolha, titulo) {
  if (!jid.endsWith('@g.us')) {
    await responder(sock, jid, 'Os rankings são consultados dentro de um grupo onde o Tico participa.', msg);
    return;
  }
  const autor = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!autor) {
    await responder(sock, jid, 'Cadastre seu perfil neste grupo antes de consultar o ranking.', msg);
    return;
  }

  let membrosAtuais;
  try {
    membrosAtuais = await obterMembrosGrupo(sock, jid);
  } catch {
    await responder(sock, jid, 'Não consegui confirmar sua participação neste grupo.', msg);
    return;
  }
  if (!membroConfirmado(membrosAtuais, autor)) {
    await responder(sock, jid, 'Não consegui confirmar sua participação neste grupo.', msg);
    return;
  }

  const encontrados = await PPPPerfil.find({
    ativo: true,
    faixaEtaria: autor.faixaEtaria,
  }).lean();
  encontrados.sort((a, b) =>
    new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)
  );

  const grupos = [...new Set(encontrados.map(perfil => perfil.grupoId).filter(Boolean))];
  const membrosPorGrupo = new Map([[jid, membrosAtuais]]);
  for (let i = 0; i < grupos.length; i += 10) {
    await Promise.all(grupos.slice(i, i + 10).filter(grupoId => !membrosPorGrupo.has(grupoId)).map(async grupoId => {
      try { membrosPorGrupo.set(grupoId, await obterMembrosGrupo(sock, grupoId)); } catch { /* grupo indisponível */ }
    }));
  }

  const identidades = new Set();
  const perfis = [];
  for (const perfil of encontrados) {
    const ids = idsDoPerfil(perfil);
    const membros = membrosPorGrupo.get(perfil.grupoId);
    if (!membros || !membroConfirmado(membros, perfil) || !ids.length ||
        temIntersecao(autor.bloqueados || [], ids) || ids.some(id => identidades.has(id))) continue;
    for (const id of ids) identidades.add(id);
    perfis.push(perfil);
  }

  const acoes = await PPPAcao.find({ escolha }).select('perfilCodigo').lean();
  const contagem = new Map();
  for (const acao of acoes) {
    contagem.set(acao.perfilCodigo, (contagem.get(acao.perfilCodigo) || 0) + 1);
  }
  const linhas = perfis
    .map(perfil => ({
      nome: sanitizarTexto(perfil.nome, 32) || 'Participante',
      total: contagem.get(perfil.codigo) || 0,
    }))
    .filter(item => item.total > 0)
    .sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome))
    .slice(0, 10)
    .map((item, i) => (i + 1) + '. *' + item.nome + '* — ' + item.total);

  await responder(sock, jid,
    '*RANKING DA REDE PPP TICO — ' + titulo.toUpperCase() + '*\n\n' +
    (linhas.length ? linhas.join('\n') : 'Ainda não há resultados para este ranking.') +
    '\n\nRanking global separado por faixa etária. Nenhum número de telefone é exibido.',
    msg);
}

module.exports = { handleVerPerfil, handleEstatisticas, handleRanking };