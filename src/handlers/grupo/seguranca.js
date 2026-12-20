'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const { normalizarJid, normalizarJidUsuario, resolvePhoneAndJid } = require('../../utils/identity');
const {
  somenteGrupo,
  checkAdmin,
  isAdmin,
  normalizeJidBase,
  resolveTargetJid,
  getGroupMetadataCached,
  getGroupOwner,
} = require('./helpers');
const { normalizarDominio } = require('../../utils/links');
const { getAlternateSenderJids, getParticipantJids, resolveDisplayName } = require('../../utils/identity');
const { isOwnerIdentity } = require('../extras/_shared');
const { enviarAjudaTico } = require('../../utils/tico-help');
const { getCommandPrefix, extractArgs, getGroupPrefix } = require('../../utils/prefixos');

function obterTexto(msg, content) {
  return content?.conversation || content?.extendedTextMessage?.text ||
    content?.imageMessage?.caption || content?.videoMessage?.caption || '';
}

function argumentosDoComando(texto, comando, jid) {
  return extractArgs(texto, comando, jid);
}
function normalizarBaseJid(jid) {
  return normalizeJidBase(jid || '');
}

function encontrarParticipante(meta, jid) {
  const alvo = normalizarJidUsuario(jid);
  if (!alvo) return null;
  return meta?.participants?.find(p => getParticipantJids(p).includes(alvo)) || null;
}

async function encontrarParticipanteDoGrupo(meta, jid) {
  const jidNorm = normalizarJidUsuario(jid);
  if (!jidNorm) return null;
  const encontrado = encontrarParticipante(meta, jidNorm);
  if (encontrado) return encontrado;
  const identidade = await resolvePhoneAndJid(jidNorm).catch(() => null);
  const alternateJid = identidade?.pnJid === jidNorm ? identidade.lidJid : identidade?.pnJid;
  return alternateJid ? encontrarParticipante(meta, alternateJid) : null;
}

function idsDoParticipante(participante, fallback) {
  return [...new Set([...getParticipantJids(participante), normalizarJidUsuario(fallback)]
    .filter(Boolean))];
}

function temPermissaoSalva(lista, participante, fallback) {
  const identidades = new Set(idsDoParticipante(participante, fallback));
  return (Array.isArray(lista) ? lista : [])
    .some(id => identidades.has(normalizarJidUsuario(id)));
}

function invalidarCacheConfig(jid) {
  try { require('../../router').invalidateGrupoConfigCache(jid); } catch { /* router ainda pode estar carregando */ }
}

async function confirmarDonoDoGrupo(sock, jid, msg) {
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const senderAlternateJids = getAlternateSenderJids(msg);
  const globalOwner = await isOwnerIdentity(senderJid, senderAlternateJids);
  const meta = await getGroupMetadataCached(sock, jid, true).catch(() => null);
  const sender = await encontrarParticipanteDoGrupo(meta, senderJid);
  const owner = await getGroupOwner(sock, jid).catch(() => null);
  const identidadesRemetente = new Set([
    senderJid,
    ...senderAlternateJids,
    ...getParticipantJids(sender),
  ].filter(valor => typeof valor === 'string' && valor.includes('@'))
    .map(valor => normalizarJidUsuario(valor)).filter(Boolean));
  const isOwner = globalOwner || sender?.admin === 'superadmin' || (
    owner && identidadesRemetente.has(normalizarJidUsuario(owner))
  );
  if (!isOwner) {
    await sock.sendMessage(jid, {
      text: '🔒 Apenas o dono do grupo pode conceder ou remover a permissão especial de promoção/rebaixamento.',
    }, { quoted: msg });
    return null;
  }
  return meta;
}

async function handlePermLink(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'permlink')) return;

  const texto = obterTexto(msg, content);
  const argumento = argumentosDoComando(texto, 'permlink', jid);
  const prefixoInformado = getCommandPrefix(texto, 'permlink', jid) || getGroupPrefix(jid) || '!';
  if (!argumento) {
    const ajuda = [
      '╔══════════════════════╗',
      '       🔥 Tico 🔥',
      '╚══════════════════════╝',
      '',
      '🔗 *PERMITIR UM DOMÍNIO*',
      'Adicione um site à lista branca do anti-link deste grupo.',
      '━━━━━━━━━━━━━━━━━━━━━━━━',
      '',
      '📌 *COMO USAR*',
      '▸ ' + prefixoInformado + 'permlink <domínio>',
      '',
      '💡 *EXEMPLOS*',
      '▸ ' + prefixoInformado + 'permlink youtube.com',
      '▸ ' + prefixoInformado + 'permlink instagram.com',
      '▸ ' + prefixoInformado + 'permlink discord.com',
      '',
      '✅ O domínio e seus subdomínios serão permitidos.',
      '⚠️ Os demais domínios continuarão sujeitos ao anti-link quando ele estiver ativado.',
      '',
      '🧹 *PARA REMOVER UM DOMÍNIO*',
      '▸ ' + prefixoInformado + 'rmpermlink <domínio>',
      '',
      '📋 Para consultar os domínios liberados, use:',
      '▸ ' + prefixoInformado + 'listlinkbranco',
      '━━━━━━━━━━━━━━━━━━━━━━━━',
    ].join('\n');
    await sock.sendMessage(jid, { text: ajuda }, { quoted: msg });
    return;
  }

  const dominio = normalizarDominio(argumento);
  if (!dominio) {
    await sock.sendMessage(jid, {
      text: [
        '╔══════════════════════╗',
        '       🔥 Tico 🔥',
        '╚══════════════════════╝',
        '',
        '⚠️ *DOMÍNIO INVÁLIDO*',
        'Não consegui reconhecer esse endereço.',
        '',
        'Use o formato:',
        '▸ ' + prefixoInformado + 'permlink exemplo.com',
        '',
        'Exemplo: ' + prefixoInformado + 'permlink youtube.com',
        '━━━━━━━━━━━━━━━━━━━━━━━━',
      ].join('\n'),
    }, { quoted: msg });
    return;
  }

  const atual = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const lista = Array.isArray(atual?.linksPermitidos) ? atual.linksPermitidos : [];
  if (lista.some(item => normalizarDominio(item) === dominio)) {
    await sock.sendMessage(jid, { text: `ℹ️ *${dominio}* já está na lista branca.` }, { quoted: msg });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $addToSet: { linksPermitidos: dominio } },
    { upsert: true, returnDocument: 'after' },
  );
  invalidarCacheConfig(jid);
  await sock.sendMessage(jid, {
    text: `✅ *${dominio}* foi adicionado à lista branca.\n_O anti-link continuará bloqueando outros domínios quando estiver ativado._`,
  }, { quoted: msg });
}

async function handleRemovePermLink(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'rmpermlink')) return;

  const texto = obterTexto(msg, content);
  const argumento = argumentosDoComando(texto, 'rmpermlink', jid);
  const prefixo = getCommandPrefix(texto, 'rmpermlink', jid) || getGroupPrefix(jid) || '!';
  const dominio = normalizarDominio(argumento);
  if (!dominio) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'rmpermlink',
      prefixo,
      titulo: 'REMOVER UM DOMÍNIO PERMITIDO',
      descricao: 'Retire um site da lista branca do anti-link deste grupo.',
      formato: '<domínio>',
      exemplos: ['youtube.com', 'instagram.com'],
      observacoes: ['Depois da remoção, links desse domínio voltam a ser bloqueados quando o anti-link estiver ativado.'],
      relacionados: [prefixo + 'permlink <domínio>', prefixo + 'listlinkbranco'],
    });
    return;
  }

  const atual = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const lista = Array.isArray(atual?.linksPermitidos) ? atual.linksPermitidos : [];
  const filtrada = lista.filter(item => normalizarDominio(item) !== dominio);
  if (filtrada.length === lista.length) {
    await sock.sendMessage(jid, { text: `ℹ️ *${dominio}* não está na lista branca.` }, { quoted: msg });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { linksPermitidos: filtrada } },
    { upsert: true, returnDocument: 'after' },
  );
  invalidarCacheConfig(jid);
  await sock.sendMessage(jid, { text: `✅ *${dominio}* foi removido da lista branca.` }, { quoted: msg });
}

async function handleListLinkBranco(sock, msg, jid, prefixo = getGroupPrefix(jid)) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'listlinkbranco')) return;

  const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const lista = [...new Set((cfg?.linksPermitidos || []).map(normalizarDominio).filter(Boolean))].sort();
  const texto = lista.length
    ? `⚪ *LISTA BRANCA DE LINKS* ⚪\n\n${lista.map((item, i) => `${i + 1}. ${item}`).join('\n')}\n\n_Total: ${lista.length} domínio(s)_`
    : '⚪ A lista branca está vazia.\n\nUse *' + prefixo + 'permlink youtube.com* para adicionar um domínio.';
  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

async function handlePermAdm(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'permadm')) return;

  const meta = await confirmarDonoDoGrupo(sock, jid, msg);
  if (!meta) return;
  const alvo = await resolveTargetJid(sock, msg, content, jid);
  if (!alvo) {
    await sock.sendMessage(jid, { text: '⚠️ Marque um administrador. Exemplo: *!permadm @usuario*' }, { quoted: msg });
    return;
  }

  const participante = await encontrarParticipanteDoGrupo(meta, alvo);
  if (!participante || !participante.admin) {
    await sock.sendMessage(jid, { text: '⚠️ A permissão especial só pode ser dada a alguém que já seja administrador do grupo.' }, { quoted: msg });
    return;
  }
  if (participante.admin === 'superadmin') {
    await sock.sendMessage(jid, { text: '👑 O dono do grupo já tem essa permissão automaticamente.' }, { quoted: msg });
    return;
  }

  const ids = idsDoParticipante(participante, alvo);
  const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  if (temPermissaoSalva(cfg?.admsPermissao, participante, alvo)) {
    const nomeAlvo = await resolveDisplayName(alvo, sock, {}, {
      candidateJids: ids,
      preferredName: participante.notify || participante.name,
      fallback: 'Administrador',
    });
    await sock.sendMessage(jid, { text: '✅ *' + nomeAlvo + '* já tem permissão especial.' }, { quoted: msg });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $addToSet: { admsPermissao: { $each: ids } } },
    { upsert: true, returnDocument: 'after' },
  );
  invalidarCacheConfig(jid);
  const nomeAlvo = await resolveDisplayName(alvo, sock, {}, {
    candidateJids: ids,
    preferredName: participante.notify || participante.name,
    fallback: 'Administrador',
  });
  await sock.sendMessage(jid, {
    text: '👑 Permissão especial concedida a *' + nomeAlvo + '*. Agora pode promover membros e rebaixar administradores.',
  }, { quoted: msg });
}

async function handleRemovePermAdm(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'rmpermadm')) return;

  const meta = await confirmarDonoDoGrupo(sock, jid, msg);
  if (!meta) return;
  const alvo = await resolveTargetJid(sock, msg, content, jid);
  if (!alvo) {
    await sock.sendMessage(jid, { text: '⚠️ Marque o administrador. Exemplo: *!rmpermadm @usuario*' }, { quoted: msg });
    return;
  }

  const participante = await encontrarParticipanteDoGrupo(meta, alvo);
  if (participante?.admin === 'superadmin') {
    await sock.sendMessage(jid, { text: '👑 O dono do grupo tem permissão automática, que não pode ser removida por este comando.' }, { quoted: msg });
    return;
  }

  const idsAlvo = new Set(idsDoParticipante(participante, alvo));
  const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const lista = Array.isArray(cfg?.admsPermissao) ? cfg.admsPermissao : [];
  const filtrada = lista.filter(id => !idsAlvo.has(normalizarJidUsuario(id)));
  if (filtrada.length === lista.length) {
    await sock.sendMessage(jid, { text: 'ℹ️ Esse administrador não tem permissão especial registrada.' }, { quoted: msg });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { admsPermissao: filtrada } },
    { upsert: true, returnDocument: 'after' },
  );
  invalidarCacheConfig(jid);
  await sock.sendMessage(jid, {
    text: `✅ Permissão especial removida de *@${normalizarBaseJid(idsAlvo.values().next().value || alvo)}*.`,
    mentions: [participante?.id || alvo],
  }, { quoted: msg });
}

async function handleAdmsPerm(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'admsperm')) return;

  const meta = await getGroupMetadataCached(sock, jid, true).catch(() => null);
  if (!meta?.participants) {
    await sock.sendMessage(jid, { text: '❌ Não consegui consultar os administradores do grupo.' }, { quoted: msg });
    return;
  }
  const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const lista = Array.isArray(cfg?.admsPermissao) ? cfg.admsPermissao : [];
  const autorizados = meta.participants.filter(p => p?.admin && (
    p.admin === 'superadmin' || temPermissaoSalva(lista, p, p.id)
  ));

  if (!autorizados.length) {
    await sock.sendMessage(jid, { text: '👑 Nenhum administrador com permissão especial foi configurado. O dono do grupo recebe essa permissão automaticamente.' }, { quoted: msg });
    return;
  }
  const linhas = autorizados.map((p, i) => {
    const tipo = p.admin === 'superadmin' ? 'Dono do grupo — permissão automática' : 'Permissão especial';
    return `${i + 1}. @${normalizarBaseJid(p.id)} — ${tipo}`;
  });
  await sock.sendMessage(jid, {
    text: `👑 *ADMINS COM PERMISSÃO PARA PROMOVER/REBAIXAR*\n\n${linhas.join('\n')}\n\n_Total: ${autorizados.length}_`,
    mentions: autorizados.map(p => p.id).filter(Boolean),
  }, { quoted: msg });
}

module.exports = {
  handlePermLink,
  handleRemovePermLink,
  handleListLinkBranco,
  handlePermAdm,
  handleRemovePermAdm,
  handleAdmsPerm,
};
