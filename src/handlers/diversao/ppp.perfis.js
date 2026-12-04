'use strict';

const crypto = require('node:crypto');
const { enviarPerfilPPP } = require('./ppp.detalhes');
const {
  PPPPerfil, PPPAcao, PPPMatch, PPPDenuncia,
  obterFaixaEtaria, sanitizarTexto, gerarCodigoPPP, idsUnicos,
  formatarPerfilPPP, perfilAtendePreferenciasPPP, isGroupJid, idsDoPerfil, temIntersecao,
  obterMembrosGrupo, membroConfirmado, responder, responderPrivado,
  localizarPerfilDoUsuario,
} = require('./ppp.shared');

async function handleCadastro(sock, msg, jid, senderJid, aliases, author, args) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Para cadastrar seu perfil, use !regppp <idade> [apelido] dentro do grupo em que deseja participar.', msg);
    return;
  }

  const partes = String(args || '').trim().split(/\s+/).filter(Boolean);
  const idade = Number(partes.shift());
  const faixaEtaria = obterFaixaEtaria(idade);
  if (!faixaEtaria) {
    await responder(sock, jid, 'Informe uma idade válida a partir de 13 anos. Exemplo: !regppp 18 Alex', msg);
    return;
  }

  const aliasesUsuario = idsUnicos(senderJid, aliases);
  const existente = await localizarPerfilDoUsuario(jid, aliasesUsuario);
  if (existente) {
    await responder(sock, jid, 'Você já tem um perfil PPP neste grupo. Use !meuppp, !nomeppp ou !pppbio para administrá-lo.', msg);
    return;
  }

  const nome = sanitizarTexto(partes.join(' ') || author || 'Participante', 32);
  if (!nome) {
    await responder(sock, jid, 'Escolha um apelido com até 32 caracteres.', msg);
    return;
  }

  let perfil = null;
  for (let tentativa = 0; tentativa < 4 && !perfil; tentativa++) {
    try {
      perfil = await PPPPerfil.create({
        grupoId: jid,
        userJid: aliasesUsuario[0],
        identificadores: aliasesUsuario,
        codigo: gerarCodigoPPP(),
        nome,
        idade,
        faixaEtaria,
      });
    } catch (error) {
      if (error?.code === 11000 && tentativa < 3) continue;
      throw error;
    }
  }

  await responder(sock, jid,
    '*PPP TICO — CADASTRO CONCLUÍDO*\n\n' +
    'Seu perfil está ativo na rede PPP Tico, *' + nome + '*!\n' +
    'Pessoas de outros grupos onde o Tico participa também poderão encontrar seu perfil.\n\n' +
    'Use !menuppp para ver os comandos e !ppp para descobrir perfis da rede neste grupo.',
    msg);
}

async function handleEditarPerfil(sock, msg, jid, senderJid, aliases, command, args) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Este comando deve ser usado no grupo em que você se cadastrou.', msg);
    return;
  }
  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) {
    await responder(sock, jid, 'Você ainda não tem perfil neste grupo. Use !regppp <idade> [apelido].', msg);
    return;
  }

  const valor = sanitizarTexto(args, command === 'bioppp' ? 160 : 32);
  if (!valor) {
    await responder(sock, jid, command === 'bioppp'
      ? 'Escreva uma apresentação. Para apagar sua bio, use !pppbio limpar.'
      : 'Informe o novo apelido. Exemplo: !nomeppp Alex', msg);
    return;
  }

  if (command === 'bioppp') perfil.bio = /^limpar$/i.test(valor) ? '' : valor;
  else perfil.nome = valor;
  await perfil.save();

  await responder(sock, jid,
    command === 'bioppp'
      ? (perfil.bio ? 'Sua apresentação foi actualizada.' : 'Sua apresentação foi removida.')
      : 'Seu apelido no PPP agora é *' + perfil.nome + '*.',
    msg);
}

async function handleVerPerfil(sock, msg, jid, senderJid, aliases, getPrefix) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Use !meuppp no grupo em que você se cadastrou.', msg);
    return;
  }
  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) {
    await responder(sock, jid, 'Você ainda não tem perfil neste grupo. Use !regppp <idade> [apelido].', msg);
    return;
  }
  const prefixo = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  try {
    await enviarPerfilPPP(sock, senderJid, perfil, prefixo || '!');
    const [recebeuPega, recebeuPensa, recebeuPassa, deuPega, deuPensa, deuPassa, matches] = await Promise.all([
      PPPAcao.countDocuments({ perfilCodigo: perfil.codigo, escolha: 'pega' }),
      PPPAcao.countDocuments({ perfilCodigo: perfil.codigo, escolha: 'pensa' }),
      PPPAcao.countDocuments({ perfilCodigo: perfil.codigo, escolha: 'passa' }),
      PPPAcao.countDocuments({ avaliadorPerfilCodigo: perfil.codigo, escolha: 'pega' }),
      PPPAcao.countDocuments({ avaliadorPerfilCodigo: perfil.codigo, escolha: 'pensa' }),
      PPPAcao.countDocuments({ avaliadorPerfilCodigo: perfil.codigo, escolha: 'passa' }),
      PPPMatch.countDocuments({ $or: [{ codigoA: perfil.codigo }, { codigoB: perfil.codigo }] }),
    ]);
    const estatisticas = '*SUAS ESTATÍSTICAS PPP*\n\nRecebidos — PEGO: *' + recebeuPega + '* | PENSO: *' + recebeuPensa + '* | PASSO: *' + recebeuPassa + '*\nEnviados — PEGO: *' + deuPega + '* | PENSO: *' + deuPensa + '* | PASSO: *' + deuPassa + '*\nMatches: *' + matches + '*';
    await sock.sendMessage(senderJid, { text: estatisticas });
    await responder(sock, jid, 'Enviei seu perfil e suas estatísticas PPP na conversa privada com o Tico.', msg);
  } catch {
    await responder(sock, jid, 'Não consegui enviar seu perfil e estatísticas no privado. Abra a conversa com o Tico e tente novamente.', msg);
  }
}

async function handleDescobrir(sock, msg, jid, senderJid, aliases, getPrefix, interfaceOptions = {}) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Para receber perfis da rede PPP Tico, use !ppp em um grupo onde o Tico participa.', msg);
    return;
  }

  const identidade = idsUnicos(senderJid, aliases);
  const autor = await localizarPerfilDoUsuario(jid, identidade);
  if (!autor) {
    await responder(sock, jid, 'Antes de participar, cadastre seu perfil neste grupo com !regppp <idade> [apelido].', msg);
    return;
  }

  let membrosDoGrupoAtual;
  try {
    membrosDoGrupoAtual = await obterMembrosGrupo(sock, jid);
  } catch {
    await responder(sock, jid, 'Não consegui confirmar sua participação neste grupo.', msg);
    return;
  }
  if (!membroConfirmado(membrosDoGrupoAtual, autor)) {
    await responder(sock, jid, 'Não consegui confirmar sua participação neste grupo.', msg);
    return;
  }

  const jaAvaliados = await PPPAcao.find({
    $or: [
      { avaliadorJid: { $in: identidade } },
      { avaliadorAliases: { $in: identidade } },
    ],
  }).select('perfilCodigo').lean();
  const codigosVistos = new Set(jaAvaliados.map(item => item.perfilCodigo));

  const encontrados = await PPPPerfil.find({
    ativo: true,
    faixaEtaria: autor.faixaEtaria,
    _id: { $ne: autor._id },
  }).lean();
  encontrados.sort((a, b) =>
    new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)
  );
  const candidatos = encontrados.slice(0, 500);

  // Cada grupo de origem é confirmado separadamente. Se o Tico já saiu do grupo,
  // os perfis daquele grupo deixam de integrar a rede disponível.
  const grupos = [...new Set(candidatos.map(perfil => perfil.grupoId).filter(Boolean))];
  const membrosPorGrupo = new Map([[jid, membrosDoGrupoAtual]]);
  for (let i = 0; i < grupos.length; i += 10) {
    await Promise.all(grupos.slice(i, i + 10).filter(grupoId => !membrosPorGrupo.has(grupoId)).map(async grupoId => {
      try {
        membrosPorGrupo.set(grupoId, await obterMembrosGrupo(sock, grupoId));
      } catch {
        // Grupo indisponível para o Tico.
      }
    }));
  }

  // Perfis antigos duplicados da mesma pessoa em grupos diferentes geram uma só opção.
  const identidadesVistas = new Set(identidade);
  const perfisUnicos = [];
  for (const perfil of candidatos) {
    const ids = idsDoPerfil(perfil);
    const membros = membrosPorGrupo.get(perfil.grupoId);
    if (!membros || !membroConfirmado(membros, perfil) || !ids.length) continue;
    if (ids.some(id => identidadesVistas.has(id))) continue;
    for (const id of ids) identidadesVistas.add(id);
    perfisUnicos.push(perfil);
  }

  const disponiveis = perfisUnicos.filter(perfil => {
    const idsAlvo = idsDoPerfil(perfil);
    if (codigosVistos.has(perfil.codigo)) return false;
    if (temIntersecao(autor.bloqueados || [], idsAlvo)) return false;
    if (temIntersecao(perfil.bloqueados || [], identidade)) return false;
    return perfilAtendePreferenciasPPP(autor, perfil);
  });

  if (!disponiveis.length) {
    await responder(sock, jid, 'Não há novos perfis compatíveis disponíveis na rede PPP Tico agora. Você pode já ter avaliado todos os perfis da sua faixa etária.', msg);
    return;
  }

  const escolhido = disponiveis[crypto.randomInt(disponiveis.length)];
  const prefixo = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  try {
    await enviarPerfilPPP(sock, jid, escolhido, prefixo || '!', interfaceOptions);
  } catch {
    await responder(sock, jid, 'Não consegui publicar esse perfil neste grupo. Tente novamente.', msg);
  }
}

async function handleSair(sock, msg, jid, senderJid, aliases) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Use !sairppp no grupo em que deseja excluir seu perfil.', msg);
    return;
  }
  const identidade = idsUnicos(senderJid, aliases);
  const perfil = await localizarPerfilDoUsuario(jid, identidade);
  if (!perfil) {
    await responder(sock, jid, 'Você não possui perfil PPP ativo neste grupo.', msg);
    return;
  }
  await Promise.all([
    PPPAcao.deleteMany({
      $or: [
        { avaliadorPerfilCodigo: perfil.codigo },
        { perfilCodigo: perfil.codigo },
      ],
    }),
    PPPMatch.deleteMany({
      $or: [{ codigoA: perfil.codigo }, { codigoB: perfil.codigo }],
    }),
    PPPDenuncia.deleteMany({ perfilCodigo: perfil.codigo }),
    PPPPerfil.deleteOne({ _id: perfil._id }),
  ]);
  await responder(sock, jid, 'Seu perfil e os dados de participação vinculados a ele foram excluídos da rede PPP.', msg);
}

module.exports = { handleCadastro, handleEditarPerfil, handleVerPerfil, handleDescobrir, handleSair };