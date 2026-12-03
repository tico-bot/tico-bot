'use strict';

const {
  PPPPerfil, PPPAcao, PPPMatch, PPPDenuncia,
  sanitizarTexto, gerarChaveMatch, idsUnicos,
  isGroupJid, idsDoPerfil, temIntersecao,
  obterMembrosGrupo, membroConfirmado, responder,
  localizarPerfilDoUsuario,
} = require('./ppp.shared');
async function criarMatch(sock, autor, alvo, grupoId) {
  const chave = gerarChaveMatch(grupoId, autor.userJid, alvo.userJid);
  const existente = await PPPMatch.findOne({ chave }).lean();
  const match = await PPPMatch.findOneAndUpdate(
    { chave },
    {
      $setOnInsert: {
        grupoId,
        chave,
        participanteA: [autor.userJid, alvo.userJid].sort()[0],
        participanteB: [autor.userJid, alvo.userJid].sort()[1],
        codigoA: [autor, alvo].sort((a, b) => a.userJid.localeCompare(b.userJid))[0].codigo,
        codigoB: [autor, alvo].sort((a, b) => a.userJid.localeCompare(b.userJid))[1].codigo,
        ativo: true,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  if (!existente) {
    const mensagem = [
      '💘 *MATCH CONFIRMADO NO PPP TICO!*',
      '',
      'Duas pessoas deste grupo escolheram PEGO uma à outra.',
      'Se você participou deste Match e quer descobrir quem foi, chame o Tico no privado e envie *!matchs*.',
      '',
      'A identidade não será revelada nesta mensagem do grupo.',
    ].join('\n');
    await Promise.allSettled([sock.sendMessage(grupoId, { text: mensagem })]);
  }
  return match;
}

async function handleEscolha(sock, msg, jid, senderJid, aliases, escolha, args) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Use !' + ({ pega: 'pego', pensa: 'penso', passa: 'passo' })[escolha] + ' <código> no grupo em que você participa do PPP.', msg);
    return;
  }

  const nomeComando = ({ pega: 'pego', pensa: 'penso', passa: 'passo' })[escolha] || escolha;
  const codigo = String(args || '').trim().split(/\s+/)[0]?.toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(codigo || '')) {
    await responder(sock, jid, 'Informe o código de 8 caracteres que aparece no perfil. Exemplo: !' + nomeComando + ' A1B2C3D4', msg);
    return;
  }

  const identidade = idsUnicos(senderJid, aliases);
  const alvo = await PPPPerfil.findOne({ grupoId: jid, codigo, ativo: true });
  if (!alvo) {
    await responder(sock, jid, '❌ Esse perfil não existe ou não está mais ativo.', msg);
    return;
  }

  const autor = await localizarPerfilDoUsuario(jid, identidade);
  if (!autor) {
    await responder(sock, jid, '❌ Você não possui um perfil ativo no grupo deste participante.', msg);
    return;
  }
  if (autor.codigo === alvo.codigo || temIntersecao(idsDoPerfil(autor), idsDoPerfil(alvo))) {
    await responder(sock, jid, 'Você não pode avaliar seu próprio perfil.', msg);
    return;
  }
  if (autor.faixaEtaria !== alvo.faixaEtaria) {
    await responder(sock, jid, '❌ Este perfil não está disponível para a sua faixa etária.', msg);
    return;
  }

  const membros = await obterMembrosGrupo(sock, alvo.grupoId);
  if (!membroConfirmado(membros, idsDoPerfil(autor)) || !membroConfirmado(membros, idsDoPerfil(alvo))) {
    await responder(sock, jid, '❌ Um dos perfis não participa mais do grupo. Esta avaliação não foi registrada.', msg);
    return;
  }
  if (temIntersecao(autor.bloqueados || [], idsDoPerfil(alvo)) ||
      temIntersecao(alvo.bloqueados || [], idsDoPerfil(autor))) {
    await responder(sock, jid, '🔒 Esta interação não está disponível.', msg);
    return;
  }

  const acaoExistente = await PPPAcao.findOne({
    grupoId: alvo.grupoId,
    perfilCodigo: alvo.codigo,
    $or: [
      { avaliadorJid: { $in: identidade } },
      { avaliadorAliases: { $in: identidade } },
    ],
  }).lean();
  if (acaoExistente) {
    await responder(sock, jid, 'Você já avaliou este perfil. Cada pessoa pode escolher apenas uma vez para cada perfil.', msg);
    return;
  }

  try {
    await PPPAcao.create({
      grupoId: alvo.grupoId,
      avaliadorJid: autor.userJid,
      avaliadorAliases: idsDoPerfil(autor),
      avaliadoJid: alvo.userJid,
      perfilCodigo: alvo.codigo,
      escolha,
    });
  } catch (error) {
    if (error?.code === 11000) {
      await responder(sock, jid, 'Você já avaliou este perfil.', msg);
      return;
    }
    throw error;
  }

  if (escolha === 'pega') {
    const idsAlvo = idsDoPerfil(alvo);
    const recíproca = await PPPAcao.findOne({
      grupoId: alvo.grupoId,
      perfilCodigo: autor.codigo,
      escolha: 'pega',
      $or: [
        { avaliadorJid: { $in: idsAlvo } },
        { avaliadorAliases: { $in: idsAlvo } },
      ],
    }).lean();

    if (recíproca) {
      await criarMatch(sock, autor, alvo, alvo.grupoId);
      return;
    }
  }

  const mensagens = {
    pega: '💘 Interesse registrado no grupo. Se a outra pessoa também escolher PEGO, haverá um Match.',
    pensa: '🤔 Sua escolha PENSA foi registrada no grupo.',
    passa: '⏭️ Perfil pulado. Esta pessoa não voltará a aparecer para você.',
  };
  await responder(sock, jid, mensagens[escolha] + '\n\nUse !ppp para receber outro perfil.', msg);
}

async function handleMatches(sock, msg, jid, senderJid, aliases) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, '🔒 Use !matchs no privado com o Tico para consultar seus matches.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const perfis = await PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: identidade } },
      { identificadores: { $in: identidade } },
    ],
  }).lean();
  const meusJids = idsUnicos(...perfis.map(perfil => perfil.userJid));
  if (!meusJids.length) {
    await responder(sock, jid, 'Você ainda não possui um perfil PPP ativo.', msg);
    return;
  }
  const matches = await PPPMatch.find({
    ativo: true,
    $or: [
      { participanteA: { $in: meusJids } },
      { participanteB: { $in: meusJids } },
    ],
  }).sort({ createdAt: -1 }).limit(30).lean();

  if (!matches.length) {
    await responder(sock, jid, '💔 Você ainda não tem matches. Continue participando do PPP nos seus grupos.', msg);
    return;
  }

  const codigos = matches.map(match =>
    meusJids.includes(match.participanteA) ? match.codigoB : match.codigoA
  );
  const parceiros = await PPPPerfil.find({ codigo: { $in: codigos } }).lean();
  const porCodigo = new Map(parceiros.map(perfil => [perfil.codigo, perfil]));
  const linhas = matches.map(match => {
    const codigo = meusJids.includes(match.participanteA) ? match.codigoB : match.codigoA;
    const perfil = porCodigo.get(codigo);
    return perfil ? '💘 ' + sanitizarTexto(perfil.nome, 32) + ' — ID: *' + perfil.codigo + '*' : null;
  }).filter(Boolean);

  await responder(sock, jid, '💘 *SEUS MATCHES PPP*\n\n' + [...new Set(linhas)].join('\n') +
    '\n\nPara partilhar o número, ambos precisam ser adultos e activar !numeroppp numero. Depois use !vercontato <ID>.', msg);
}

async function handleVerContato(sock, msg, jid, senderJid, aliases, args) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, 'Use !vercontato <ID> no privado com o Tico.', msg);
    return;
  }
  const codigo = String(args || '').trim().split(/\s+/)[0]?.toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(codigo || '')) {
    await responder(sock, jid, 'Informe o código do perfil que correspondeu com você. Exemplo: !vercontato A1B2C3D4.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const meusPerfis = await PPPPerfil.find({ ativo: true, $or: [
    { userJid: { $in: identidade } }, { identificadores: { $in: identidade } },
  ] }).lean();
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true }).lean();
  const meuPerfil = alvo ? meusPerfis.find(perfil => perfil.grupoId === alvo.grupoId) : null;
  if (!meuPerfil || !alvo || meuPerfil.codigo === alvo.codigo ||
      meuPerfil.faixaEtaria !== '18+' || alvo.faixaEtaria !== '18+' ||
      !meuPerfil.permitirContato || !alvo.permitirContato ||
      temIntersecao(meuPerfil.bloqueados || [], idsDoPerfil(alvo)) ||
      temIntersecao(alvo.bloqueados || [], idsDoPerfil(meuPerfil))) {
    await responder(sock, jid, 'Não encontrei um Match adulto com autorização mútua para partilhar contacto.', msg);
    return;
  }
  const match = await PPPMatch.findOne({
    grupoId: alvo.grupoId, ativo: true,
    $or: [
      { participanteA: meuPerfil.userJid, participanteB: alvo.userJid, codigoA: meuPerfil.codigo, codigoB: alvo.codigo },
      { participanteA: alvo.userJid, participanteB: meuPerfil.userJid, codigoA: alvo.codigo, codigoB: meuPerfil.codigo },
    ],
  }).lean();
  if (!match) {
    await responder(sock, jid, 'Não encontrei um Match adulto com autorização mútua para partilhar contacto.', msg);
    return;
  }
  let membros;
  try { membros = await obterMembrosGrupo(sock, alvo.grupoId); } catch {
    await responder(sock, jid, 'Não consegui confirmar que os dois participantes ainda estão no grupo do Match.', msg);
    return;
  }
  if (!membroConfirmado(membros, meuPerfil) || !membroConfirmado(membros, alvo)) {
    await responder(sock, jid, 'O contacto não pode ser partilhado porque um dos participantes já não está no grupo.', msg);
    return;
  }
  const pn = idsDoPerfil(alvo)
    .map(id => id.replace(/:\d+@s\.whatsapp\.net$/, '@s.whatsapp.net'))
    .find(id => /^\d{8,15}@s\.whatsapp\.net$/.test(id));
  if (!pn) {
    await responder(sock, jid, 'O WhatsApp não disponibilizou um número telefónico verificável para este Match.', msg);
    return;
  }
  await responder(sock, jid, '📞 Contacto autorizado do seu Match:\n+' + pn.split('@')[0] + '\n\nA partilha foi permitida pelos dois perfis adultos.', msg);
}
async function handleInteressesRecebidos(sock, msg, jid, senderJid, aliases) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, '🔒 Use !mepegam no privado com o Tico.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const perfis = await PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: identidade } },
      { identificadores: { $in: identidade } },
    ],
  }).lean();
  if (!perfis.length) {
    await responder(sock, jid, 'Você ainda não possui perfil PPP ativo.', msg);
    return;
  }
  const totais = await Promise.all(perfis.map(perfil =>
    PPPAcao.countDocuments({
      grupoId: perfil.grupoId,
      avaliadoJid: { $in: idsDoPerfil(perfil) },
      escolha: 'pega',
    })
  ));
  const total = totais.reduce((soma, valor) => soma + valor, 0);
  await responder(sock, jid,
    '💚 Você recebeu *' + total + '* demonstração(ões) de interesse nos seus perfis ativos.\n\n' +
    'Por privacidade, o Tico só revela a identidade quando o interesse é recíproco e vira Match.',
    msg);
}

async function handleBloqueio(sock, msg, jid, senderJid, aliases, args) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, '🔒 Use !bloquearppp <código> no privado com o Tico.', msg);
    return;
  }
  const codigo = String(args || '').trim().toUpperCase();
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true });
  if (!alvo) {
    await responder(sock, jid, '❌ Não encontrei esse perfil ativo.', msg);
    return;
  }
  const autor = await localizarPerfilDoUsuario(alvo.grupoId, idsUnicos(senderJid, aliases));
  if (!autor || autor.codigo === alvo.codigo) {
    await responder(sock, jid, '❌ Não foi possível bloquear este perfil.', msg);
    return;
  }
  await PPPPerfil.updateOne(
    { _id: autor._id },
    { $addToSet: { bloqueados: { $each: idsDoPerfil(alvo) } } }
  );
  await responder(sock, jid, '🔒 Perfil bloqueado. Vocês não voltarão a aparecer um para o outro no PPP deste grupo.', msg);
}

async function handleDenuncia(sock, msg, jid, senderJid, aliases, args) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, '🔒 Denúncias do PPP devem ser enviadas no privado: !denunciar <código> <motivo>.', msg);
    return;
  }
  const partes = String(args || '').trim().split(/\s+/);
  const codigo = (partes.shift() || '').toUpperCase();
  const motivo = sanitizarTexto(partes.join(' '), 300);
  if (!/^[A-F0-9]{8}$/.test(codigo) || motivo.length < 8) {
    await responder(sock, jid, 'Informe o código do perfil e um motivo com pelo menos 8 caracteres. Exemplo: !denunciar A1B2C3D4 comportamento inadequado', msg);
    return;
  }
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true });
  if (!alvo) {
    await responder(sock, jid, '❌ Não encontrei esse perfil ativo.', msg);
    return;
  }
  const autor = await localizarPerfilDoUsuario(alvo.grupoId, idsUnicos(senderJid, aliases));
  if (!autor || autor.codigo === alvo.codigo) {
    await responder(sock, jid, '❌ Não foi possível enviar esta denúncia.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const recentes = await PPPDenuncia.countDocuments({
    denuncianteJid: { $in: identidade },
    createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  });
  if (recentes >= 3) {
    await responder(sock, jid, '⚠️ Você atingiu o limite de 3 denúncias em 24 horas.', msg);
    return;
  }
  await PPPDenuncia.create({
    grupoId: alvo.grupoId,
    denuncianteJid: autor.userJid,
    denunciadoJid: alvo.userJid,
    perfilCodigo: alvo.codigo,
    motivo,
  });
  await PPPPerfil.updateOne(
    { _id: autor._id },
    { $addToSet: { bloqueados: { $each: idsDoPerfil(alvo) } } }
  );
  await responder(sock, jid, '🚩 Denúncia registrada. O perfil também foi bloqueado para você.', msg);
}


module.exports = { criarMatch, handleEscolha, handleMatches, handleInteressesRecebidos, handleVerContato, handleBloqueio, handleDenuncia };
