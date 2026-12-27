'use strict';

const {
  getParticipantJids,
  resolveDisplayName,
} = require('../../utils/identity');
const { prefixoDoComando } = require('../../utils/tico-help');
const {
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
} = require('../../utils/mensagens');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');
const {
  somenteGrupo,
  checkAdmin,
  getVerifiedGroupParticipant,
  resolveTargetJid,
  isBotJid,
} = require('./helpers');
const {
  getModeratorRoleStatusForJids,
  addModeratorIdentities,
  removeModeratorIdentities,
  listActiveGroupModerators,
} = require('../../services/tico-group-moderators');
const { registrarAuditoriaModerador } = require('../../services/tico-group-moderator-audit');

function obterTextoComando(msg, content) {
  return content?.conversation
    || content?.extendedTextMessage?.text
    || content?.imageMessage?.caption
    || content?.videoMessage?.caption
    || msg?.message?.conversation
    || msg?.message?.extendedTextMessage?.text
    || '';
}

function participanteEhAdmin(participant) {
  const cargo = String(participant?.admin || '').toLowerCase();
  return participant?.admin === true
    || participant?.isAdmin === true
    || cargo === 'admin'
    || cargo === 'superadmin';
}

async function enviarCartaoModeradores(sock, msg, jid, titulo, linhas = []) {
  const texto = compactarCabecalhoCartaoTico(
    formatarCartaoTicoOrnamentado(titulo, linhas)
  );
  await enviarMensagemSemCartao(
    sock,
    jid,
    { text: texto },
    msg ? { quoted: msg } : {},
  );
  return texto;
}

async function enviarAjudaGestao(sock, msg, content, jid, comando) {
  const textoComando = obterTextoComando(msg, content);
  const prefixo = prefixoDoComando(textoComando, comando);
  const formato = comando === 'promovermoderador'
    ? '@membro'
    : '@membro';

  return enviarCartaoModeradores(sock, msg, jid, '📘 GESTÃO DE MODERADORES', [
    comando === 'promovermoderador'
      ? 'Conceda o cargo de Moderador do Tico a um participante deste grupo.'
      : 'Retire o cargo de Moderador do Tico de um participante deste grupo.',
    '',
    '*COMO USAR*',
    prefixo + comando + ' ' + formato,
    '',
    '*EXEMPLO*',
    prefixo + comando + ' @membro',
    '',
    'Mencione o participante ou responda directamente a uma mensagem dele.',
    'Apenas administradores reais do grupo podem gerir este cargo.',
  ]);
}

async function resolverParticipanteAlvo(sock, msg, content, jid) {
  // A gestão de cargos não aceita conversões baseadas apenas em vínculos
  // persistidos: o alvo precisa corresponder à metadata actual do grupo.
  const targetJid = await resolveTargetJid(
    sock,
    msg,
    content,
    jid,
    { resolveStoredLidMapping: false },
  );
  if (!targetJid) return null;

  const participant = await getVerifiedGroupParticipant(sock, jid, targetJid);
  if (!participant) return { targetJid, participant: null, identifiers: [] };

  const identifiers = getParticipantJids(participant);
  if (!identifiers.length) return { targetJid, participant: null, identifiers: [] };

  return { targetJid, participant, identifiers };
}

async function handlePromoverModerador(sock, msg, content, jid, botJid, contactNames = {}) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ COMANDO APENAS EM GRUPOS', [
      'A gestão de moderadores só pode ser utilizada em grupos.',
    ]);
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'promovermoderador', { forceRefresh: true })) return;

  const target = await resolverParticipanteAlvo(sock, msg, content, jid);
  if (!target) {
    await enviarAjudaGestao(sock, msg, content, jid, 'promovermoderador');
    return;
  }
  if (!target.participant) {
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ ALVO NÃO CONFIRMADO', [
      'Não encontrei esse identificador como um único participante da metadata actual do grupo.',
      'Confira a menção ou responda directamente a uma mensagem do membro.',
    ]);
    return;
  }

  const { participant, identifiers } = target;
  if (isBotJid(participant?.id, botJid, identifiers)) {
    await enviarCartaoModeradores(sock, msg, jid, '🤖 PARTICIPANTE INVÁLIDO', [
      'O próprio Tico não pode receber o cargo de moderador.',
    ]);
    return;
  }
  if (participanteEhAdmin(participant)) {
    await enviarCartaoModeradores(sock, msg, jid, '🛡️ ADMINISTRADOR PROTEGIDO', [
      'Administradores do WhatsApp não precisam do cargo de Moderador do Tico.',
    ]);
    return;
  }
  const roleStatus = await getModeratorRoleStatusForJids(jid, identifiers, sock);
  if (roleStatus === 'active') {
    const nome = await resolveDisplayName(
      participant.id || identifiers[0],
      sock,
      contactNames,
      { candidateJids: identifiers, preferredName: participant.notify || participant.name },
    );
    await enviarCartaoModeradores(sock, msg, jid, 'ℹ️ CARGO JÁ CONCEDIDO', [
      '*' + nome + '* já é moderador(a) deste grupo.',
    ]);
    return;
  }
  if (roleStatus === 'ambiguous' || roleStatus === 'unverified') {
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ IDENTIDADE AMBÍGUA', [
      'Não consegui confirmar de forma única os identificadores PN/LID deste participante.',
      'Nenhuma alteração de cargo foi realizada. Corrija a metadata ou os identificadores do grupo e tente novamente.',
    ]);
    return;
  }

  const resultadoCargo = await addModeratorIdentities(jid, identifiers);
  if (!resultadoCargo.changed) {
    await registrarAuditoriaModerador({
      evento: 'cargo-concedido',
      grupoJid: jid,
      atorJid: msg?.key?.participant || msg?.key?.remoteJid,
      papelAtor: 'administrador',
      fase: 'execucao',
      alvoJids: identifiers,
      comando: 'promovermoderador',
      operacao: 'manage',
      resultado: 'ignorada',
      motivo: 'cargo-ja-estava-registado-no-momento-da-gravacao',
    });
    await enviarCartaoModeradores(sock, msg, jid, 'ℹ️ CARGO JÁ CONCEDIDO', [
      'O participante já consta como moderador deste grupo.',
    ]);
    return;
  }
  await registrarAuditoriaModerador({
    evento: 'cargo-concedido',
    grupoJid: jid,
    atorJid: msg?.key?.participant || msg?.key?.remoteJid,
    papelAtor: 'administrador',
    fase: 'execucao',
    alvoJids: identifiers,
    comando: 'promovermoderador',
    operacao: 'manage',
    resultado: 'sucesso',
    motivo: 'cargo-concedido-apos-validacao-da-metadata-actual',
  });
  const nome = await resolveDisplayName(
    participant.id || identifiers[0],
    sock,
    contactNames,
    { candidateJids: identifiers, preferredName: participant.notify || participant.name },
  );
  await enviarCartaoModeradores(sock, msg, jid, '🛡️ NOVO MODERADOR', [
    '*' + nome + '* recebeu o cargo de Moderador do Tico.',
    '',
    'As permissões do cargo são próprias do Tico e não alteram os cargos do WhatsApp.',
  ]);
}

async function handleRebaixarModerador(sock, msg, content, jid, botJid, contactNames = {}) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ COMANDO APENAS EM GRUPOS', [
      'A gestão de moderadores só pode ser utilizada em grupos.',
    ]);
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'rebaixarmoderador', { forceRefresh: true })) return;

  const target = await resolverParticipanteAlvo(sock, msg, content, jid);
  if (!target) {
    await enviarAjudaGestao(sock, msg, content, jid, 'rebaixarmoderador');
    return;
  }
  if (!target.participant) {
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ ALVO NÃO CONFIRMADO', [
      'Não encontrei esse identificador como um único participante da metadata actual do grupo.',
      'Confira a menção ou responda directamente a uma mensagem do membro.',
    ]);
    return;
  }

  const { participant, identifiers } = target;
  if (isBotJid(participant?.id, botJid, identifiers)) {
    await enviarCartaoModeradores(sock, msg, jid, '🤖 PARTICIPANTE INVÁLIDO', [
      'O próprio Tico não pode ser gerido como moderador.',
    ]);
    return;
  }
  const roleStatus = await getModeratorRoleStatusForJids(jid, identifiers, sock);
  if (roleStatus === 'none' || roleStatus === 'unverified') {
    const nome = await resolveDisplayName(
      participant.id || identifiers[0],
      sock,
      contactNames,
      { candidateJids: identifiers, preferredName: participant.notify || participant.name },
    );
    await enviarCartaoModeradores(sock, msg, jid, 'ℹ️ CARGO NÃO ENCONTRADO', [
      '*' + nome + '* não possui o cargo de Moderador do Tico neste grupo.',
    ]);
    return;
  }

  // Um cargo associado apenas a aliases contraditórios é removido de forma
  // conservadora pelo administrador; o alias ambíguo deixa de conceder acesso.
  const resultadoCargo = await removeModeratorIdentities(jid, identifiers);
  if (!resultadoCargo.changed) {
    await registrarAuditoriaModerador({
      evento: 'cargo-removido',
      grupoJid: jid,
      atorJid: msg?.key?.participant || msg?.key?.remoteJid,
      papelAtor: 'administrador',
      fase: 'execucao',
      alvoJids: identifiers,
      comando: 'rebaixarmoderador',
      operacao: 'manage',
      resultado: 'ignorada',
      motivo: 'cargo-ja-nao-estava-registado-no-momento-da-gravacao',
    });
    await enviarCartaoModeradores(sock, msg, jid, 'ℹ️ CARGO NÃO ENCONTRADO', [
      'O participante já não consta como moderador deste grupo.',
    ]);
    return;
  }
  await registrarAuditoriaModerador({
    evento: 'cargo-removido',
    grupoJid: jid,
    atorJid: msg?.key?.participant || msg?.key?.remoteJid,
    papelAtor: 'administrador',
    fase: 'execucao',
    alvoJids: identifiers,
    comando: 'rebaixarmoderador',
    operacao: 'manage',
    resultado: 'sucesso',
    motivo: 'cargo-removido-apos-validacao-da-metadata-actual',
  });
  const nome = await resolveDisplayName(
    participant.id || identifiers[0],
    sock,
    contactNames,
    { candidateJids: identifiers, preferredName: participant.notify || participant.name },
  );
  await enviarCartaoModeradores(sock, msg, jid, '🔰 CARGO REMOVIDO', [
    '*' + nome + '* deixou de ser moderador(a) deste grupo.',
  ]);
}

async function handleModeradores(sock, msg, jid, contactNames = {}) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ COMANDO APENAS EM GRUPOS', [
      'A lista de moderadores só pode ser consultada em grupos.',
    ]);
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'moderadores', { forceRefresh: true })) return;

  let participants;
  try {
    participants = await listActiveGroupModerators(sock, jid);
  } catch (error) {
    console.error('[handleModeradores] Não foi possível consultar moderadores:', error?.message || error);
    await enviarCartaoModeradores(sock, msg, jid, '⚠️ LISTA INDISPONÍVEL', [
      'Não consegui consultar a metadata actual do grupo. Tente novamente.',
    ]);
    return;
  }

  if (!participants.length) {
    await enviarCartaoModeradores(sock, msg, jid, '🛡️ MODERADORES DO GRUPO', [
      'Não há moderadores activos registados neste grupo.',
    ]);
    return;
  }

  const linhas = [];
  for (let index = 0; index < participants.length; index += 1) {
    const participant = participants[index];
    const identifiers = getParticipantJids(participant);
    const nome = await resolveDisplayName(
      participant.id || identifiers[0],
      sock,
      contactNames,
      {
        candidateJids: identifiers,
        preferredName: participant.notify || participant.name,
        fallback: 'Participante',
      },
    );
    linhas.push((index + 1) + '. *' + nome + '*');
  }

  await enviarCartaoModeradores(
    sock,
    msg,
    jid,
    '🛡️ MODERADORES DO GRUPO',
    ['Total: *' + participants.length + '*', '', ...linhas],
  );
}

module.exports = {
  handlePromoverModerador,
  handleRebaixarModerador,
  handleModeradores,
};
