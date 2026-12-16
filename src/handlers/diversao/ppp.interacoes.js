'use strict';

const {
  PPPPerfil, PPPAcao, PPPMatch, PPPDenuncia,
  sanitizarTexto, gerarChaveMatch, idsUnicos,
  isGroupJid, idsDoPerfil, temIntersecao,
  obterMembrosGrupo, membroConfirmado, responder,
  localizarPerfilDoUsuario,
} = require('./ppp.shared');
const { mensagemCadastroPPP } = require('../../utils/ppp-site');
const Notification = require('../../models/Notification');
const mongoose = require('mongoose');
const identidade = require('../../utils/identity');

async function registrarNotificacaoPPP({ recipientId, actorId = null, type, dedupeKey }) {
  try {
    if (!recipientId || !dedupeKey) return;
    // O perfil PPP pode estar gravado sob PN ou LID. A caixa de entrada web
    // pertence ao idWhatsApp canÃ³nico da conta autenticada.
    const resolverConta = async jid => {
      if (!jid || mongoose.connection.readyState !== 1) return jid;
      try {
        return await identidade.resolveCanonicalUserId(jid) || jid;
      } catch {
        return jid;
      }
    };
    const [destinatario, atorResolvido] = await Promise.all([
      resolverConta(recipientId),
      resolverConta(actorId),
    ]);
    await Notification.updateOne(
      { dedupeKey },
      { $setOnInsert: { recipientId: destinatario, actorId: atorResolvido, type, dedupeKey } },
      { upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    // A notificaÃ§Ã£o Ã© complementar: uma falha nÃ£o pode desfazer a interaÃ§Ã£o PPP.
    console.warn('[PPP notifications] NÃ£o foi possÃ­vel guardar uma notificaÃ§Ã£o:', error?.message || error);
  }
}
async function criarMatch(sock, autor, alvo, grupoAnuncio) {
  const participantes = [autor, alvo].sort((a, b) => a.userJid.localeCompare(b.userJid));
  const chave = gerarChaveMatch('rede-ppp', autor.codigo, alvo.codigo);
  const consultaPar = {
    ativo: true,
    $or: [
      { codigoA: autor.codigo, codigoB: alvo.codigo },
      { codigoA: alvo.codigo, codigoB: autor.codigo },
    ],
  };
  const existente = await PPPMatch.findOne(consultaPar).lean();
  if (existente) return existente;

  const match = await PPPMatch.findOneAndUpdate(
    { chave },
    {
      $setOnInsert: {
        grupoId: grupoAnuncio,
        chave,
        participanteA: participantes[0].userJid,
        participanteB: participantes[1].userJid,
        codigoA: participantes[0].codigo,
        codigoB: participantes[1].codigo,
        ativo: true,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  const chaveNotificacao = 'ppp_match:' + String(match.chave || chave);
  await Promise.all([
    registrarNotificacaoPPP({
      recipientId: participantes[0].userJid,
      actorId: participantes[1].userJid,
      type: 'ppp_match',
      dedupeKey: chaveNotificacao + ':' + participantes[0].userJid,
    }),
    registrarNotificacaoPPP({
      recipientId: participantes[1].userJid,
      actorId: participantes[0].userJid,
      type: 'ppp_match',
      dedupeKey: chaveNotificacao + ':' + participantes[1].userJid,
    }),
  ]);
  const mensagem = [
    '🎉 *MATCH CONFIRMADO NA REDE PPP TICO!*',
    '',
    'Duas pessoas da rede escolheram PEGO uma à outra.',
    'Se você participou deste Match e quer descobrir quem foi, chame o Tico no privado e envie *!matchs*.',
    '',
    'A identidade não será revelada nesta mensagem do grupo.',
  ].join('\n');
  await Promise.allSettled([sock.sendMessage(grupoAnuncio, { text: mensagem })]);
  return match;
}

async function handleEscolha(sock, msg, jid, senderJid, aliases, escolha, args) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Use !' + ({ pega: 'pego', pensa: 'penso', passa: 'passo' })[escolha] + ' <código> no grupo onde recebeu o perfil.', msg);
    return;
  }

  const nomeComando = ({ pega: 'pego', pensa: 'penso', passa: 'passo' })[escolha] || escolha;
  const codigo = String(args || '').trim().split(/\s+/)[0]?.toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(codigo || '')) {
    await responder(sock, jid, 'Informe o código de 8 caracteres que aparece no perfil. Exemplo: !' + nomeComando + ' A1B2C3D4', msg);
    return;
  }

  const identidade = idsUnicos(senderJid, aliases);
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true });
  if (!alvo) {
    await responder(sock, jid, 'Esse perfil não existe ou não está mais ativo na rede PPP Tico.', msg);
    return;
  }

  const autor = await localizarPerfilDoUsuario(jid, identidade);
  if (!autor) {
    await responder(sock, jid, mensagemCadastroPPP(), msg);
    return;
  }
  if (autor.codigo === alvo.codigo || temIntersecao(idsDoPerfil(autor), idsDoPerfil(alvo))) {
    await responder(sock, jid, 'Você não pode avaliar seu próprio perfil.', msg);
    return;
  }
  if (autor.faixaEtaria !== alvo.faixaEtaria) {
    await responder(sock, jid, 'Esse perfil não está disponível para a sua faixa etária.', msg);
    return;
  }

  let membrosAutor;
  let membrosAlvo;
  try {
    membrosAutor = await obterMembrosGrupo(sock, jid);
    membrosAlvo = alvo.grupoId === jid
      ? membrosAutor
      : await obterMembrosGrupo(sock, alvo.grupoId);
  } catch {
    await responder(sock, jid, 'Não consegui confirmar a participação de um dos perfis nos grupos onde foram cadastrados. A escolha não foi registrada.', msg);
    return;
  }
  if (!membroConfirmado(membrosAutor, autor) || !membroConfirmado(membrosAlvo, alvo)) {
    await responder(sock, jid, 'Um dos perfis já não participa do grupo de origem. Esta escolha não foi registrada.', msg);
    return;
  }
  if (temIntersecao(autor.bloqueados || [], idsDoPerfil(alvo)) ||
      temIntersecao(alvo.bloqueados || [], idsDoPerfil(autor))) {
    await responder(sock, jid, 'Esta interação não está disponível.', msg);
    return;
  }

  const acaoExistente = await PPPAcao.findOne({
    perfilCodigo: alvo.codigo,
    $or: [
      { avaliadorJid: { $in: identidade } },
      { avaliadorAliases: { $in: identidade } },
    ],
  }).lean();
  if (acaoExistente) {
    await responder(sock, jid, 'Você já avaliou este perfil. Cada pessoa pode escolher apenas uma vez para cada perfil da rede.', msg);
    return;
  }

  let acaoRegistada;
  try {
    acaoRegistada = await PPPAcao.create({
      grupoId: alvo.grupoId,
      avaliadorJid: autor.userJid,
      avaliadorAliases: idsDoPerfil(autor),
      avaliadorPerfilCodigo: autor.codigo,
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
    const reciproca = await PPPAcao.findOne({
      perfilCodigo: autor.codigo,
      escolha: 'pega',
      $or: [
        { avaliadorJid: { $in: idsAlvo } },
        { avaliadorAliases: { $in: idsAlvo } },
      ],
    }).lean();

    if (reciproca) {
      await criarMatch(sock, autor, alvo, jid);
      return;
    }
  }

  if (escolha === 'pega' && acaoRegistada?._id) {
    await registrarNotificacaoPPP({
      recipientId: alvo.userJid,
      actorId: null,
      type: 'ppp_interest',
      dedupeKey: 'ppp_interest:' + String(acaoRegistada._id),
    });
  }
  const mensagens = {
    pega: '🎉 Interesse registrado na rede PPP Tico. Se a outra pessoa também escolher PEGO, haverá um Match.',
    pensa: '🤔 Sua escolha PENSA foi registrada na rede PPP Tico.',
    passa: '⏭️ Perfil pulado. Esta pessoa não voltará a aparecer para você.',
  };
  await responder(sock, jid, mensagens[escolha] + '\n\nUse !ppp para receber outro perfil da rede.', msg);
}

async function handleMatches(sock, msg, jid, senderJid, aliases) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, 'Use !matchs no privado com o Tico para consultar seus matches.', msg);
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
  const meusCodigos = [...new Set(perfis.map(perfil => perfil.codigo))];
  if (!meusCodigos.length) {
    await responder(sock, jid, 'Você ainda não possui um perfil PPP ativo.', msg);
    return;
  }

  const matches = await PPPMatch.find({
    ativo: true,
    $or: [
      { codigoA: { $in: meusCodigos } },
      { codigoB: { $in: meusCodigos } },
    ],
  }).sort({ createdAt: -1 }).limit(30).lean();

  if (!matches.length) {
    await responder(sock, jid, '💬 Você ainda não tem matches. Continue participando da rede PPP Tico nos seus grupos.', msg);
    return;
  }

  const codigos = matches.map(match =>
    meusCodigos.includes(match.codigoA) ? match.codigoB : match.codigoA
  );
  const parceiros = await PPPPerfil.find({ codigo: { $in: codigos } }).lean();
  const porCodigo = new Map(parceiros.map(perfil => [perfil.codigo, perfil]));
  const linhas = matches.map(match => {
    const codigo = meusCodigos.includes(match.codigoA) ? match.codigoB : match.codigoA;
    const perfil = porCodigo.get(codigo);
    return perfil ? '💘 ' + sanitizarTexto(perfil.nome, 32) + ' — ID: *' + perfil.codigo + '*' : null;
  }).filter(Boolean);

  await responder(sock, jid, '💘 *SEUS MATCHES PPP*\n\n' + [...new Set(linhas)].join('\n') +
    '\n\nPara partilhar o número, os dois perfis precisam activar !numeroppp numero. Depois use !vercontato <ID>.', msg);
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
  const meusPerfis = await PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: identidade } },
      { identificadores: { $in: identidade } },
    ],
  }).lean();
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true }).lean();
  if (!alvo) {
    await responder(sock, jid, 'Não encontrei um Match ativo com autorização mútua para partilhar contacto.', msg);
    return;
  }

  const meusCodigos = meusPerfis.map(perfil => perfil.codigo);
  const match = await PPPMatch.findOne({
    ativo: true,
    $or: [
      { codigoA: codigo, codigoB: { $in: meusCodigos } },
      { codigoB: codigo, codigoA: { $in: meusCodigos } },
    ],
  }).lean();
  const meuCodigo = match ? (match.codigoA === codigo ? match.codigoB : match.codigoA) : null;
  const meuPerfil = meusPerfis.find(perfil => perfil.codigo === meuCodigo);

  if (!meuPerfil || meuPerfil.codigo === alvo.codigo ||
      !['13-17', '18+'].includes(meuPerfil.faixaEtaria) ||
      meuPerfil.faixaEtaria !== alvo.faixaEtaria ||
      !meuPerfil.permitirContato || !alvo.permitirContato ||
      temIntersecao(meuPerfil.bloqueados || [], idsDoPerfil(alvo)) ||
      temIntersecao(alvo.bloqueados || [], idsDoPerfil(meuPerfil))) {
    await responder(sock, jid, 'Não encontrei um Match ativo com autorização mútua para partilhar contacto.', msg);
    return;
  }

  let membrosMeuGrupo;
  let membrosGrupoAlvo;
  try {
    membrosMeuGrupo = await obterMembrosGrupo(sock, meuPerfil.grupoId);
    membrosGrupoAlvo = meuPerfil.grupoId === alvo.grupoId
      ? membrosMeuGrupo
      : await obterMembrosGrupo(sock, alvo.grupoId);
  } catch {
    await responder(sock, jid, 'Não consegui confirmar que os dois participantes continuam nos grupos de origem dos seus perfis.', msg);
    return;
  }
  if (!membroConfirmado(membrosMeuGrupo, meuPerfil) || !membroConfirmado(membrosGrupoAlvo, alvo)) {
    await responder(sock, jid, 'O contacto não pode ser partilhado porque um dos participantes já não está no grupo de origem do perfil.', msg);
    return;
  }

  const pn = idsDoPerfil(alvo)
    .map(id => id.replace(/:\d+@s\.whatsapp\.net$/, '@s.whatsapp.net'))
    .find(id => /^\d{8,15}@s\.whatsapp\.net$/.test(id));
  if (!pn) {
    await responder(sock, jid, 'O WhatsApp não disponibilizou um número telefónico verificável para este Match.', msg);
    return;
  }
  await responder(sock, jid, '📱 Contacto autorizado do seu Match:\n+' + pn.split('@')[0] + '\n\nA partilha foi permitida pelos dois perfis.', msg);
}

async function handleInteressesRecebidos(sock, msg, jid, senderJid, aliases) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, 'Use !mepegam no privado com o Tico.', msg);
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
    PPPAcao.countDocuments({ perfilCodigo: perfil.codigo, escolha: 'pega' })
  ));
  const total = totais.reduce((soma, valor) => soma + valor, 0);
  await responder(sock, jid,
    '💘 Você recebeu *' + total + '* demonstração(ões) de interesse nos seus perfis activos da rede PPP Tico.\n\n' +
    'Por privacidade, o Tico só revela a identidade quando o interesse é recíproco e vira Match.',
    msg);
}

async function handleBloqueio(sock, msg, jid, senderJid, aliases, args) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, 'Use !bloquearppp <código> no privado com o Tico.', msg);
    return;
  }
  const codigo = String(args || '').trim().toUpperCase();
  const alvo = await PPPPerfil.findOne({ codigo, ativo: true });
  if (!alvo) {
    await responder(sock, jid, 'Não encontrei esse perfil activo na rede.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const autores = await PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: identidade } },
      { identificadores: { $in: identidade } },
    ],
  }).lean();
  if (!autores.length || autores.some(autor => autor.codigo === alvo.codigo)) {
    await responder(sock, jid, 'Não foi possível bloquear este perfil.', msg);
    return;
  }
  await Promise.all(autores.map(autor => PPPPerfil.updateOne(
    { _id: autor._id },
    { $addToSet: { bloqueados: { $each: idsDoPerfil(alvo) } } }
  )));
  await responder(sock, jid, 'Perfil bloqueado em todos os seus registos PPP activos da rede.', msg);
}

async function handleDenuncia(sock, msg, jid, senderJid, aliases, args) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, 'Denúncias do PPP devem ser enviadas no privado: !denunciar <código> <motivo>.', msg);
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
    await responder(sock, jid, 'Não encontrei esse perfil activo na rede.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const autor = await PPPPerfil.findOne({
    ativo: true,
    $or: [
      { userJid: { $in: identidade } },
      { identificadores: { $in: identidade } },
    ],
  });
  if (!autor || autor.codigo === alvo.codigo || temIntersecao(idsDoPerfil(autor), idsDoPerfil(alvo))) {
    await responder(sock, jid, 'Não foi possível enviar esta denúncia.', msg);
    return;
  }
  const recentes = await PPPDenuncia.countDocuments({
    denuncianteJid: { $in: identidade },
    createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  });
  if (recentes >= 3) {
    await responder(sock, jid, 'Você atingiu o limite de 3 denúncias em 24 horas.', msg);
    return;
  }
  await PPPDenuncia.create({
    grupoId: alvo.grupoId,
    denuncianteJid: autor.userJid,
    denunciadoJid: alvo.userJid,
    perfilCodigo: alvo.codigo,
    motivo,
  });
  const perfisAutor = await PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: identidade } },
      { identificadores: { $in: identidade } },
    ],
  }).lean();
  await Promise.all(perfisAutor.map(perfil => PPPPerfil.updateOne(
    { _id: perfil._id },
    { $addToSet: { bloqueados: { $each: idsDoPerfil(alvo) } } }
  )));
  await responder(sock, jid, 'Denúncia registrada. O perfil também foi bloqueado nos seus registos PPP.', msg);
}

module.exports = {
  criarMatch, handleEscolha, handleMatches, handleInteressesRecebidos,
  handleVerContato, handleBloqueio, handleDenuncia,
};