'use strict';

const GrupoConfig = require('../../models/groups/GrupoConfig');

const DEFAULT_PREFIXES = ['!', '.', '/', ',', '#'];
const PREFIX_PATTERN = /^[\p{N}\p{P}\p{S}]$/u;

function isValidGroupPrefix(value) {
  return typeof value === 'string' && [...value].length === 1 && PREFIX_PATTERN.test(value);
}

// ─── Cache local de prefixos customizados por grupo ─────────────────────────
// Dono exclusivo deste módulo — não depende mais de utils/persistence.js.
// Bug corrigido: a versão anterior importava `setPrefix` de persistence.js,
// mas esse arquivo nunca exportou essa função — então `setGroupPrefix()`
// salvava o prefixo no MongoDB (GrupoConfig) só que NUNCA atualizava nada
// em memória, e `getGroupPrefix()` continuava servindo o prefixo antigo até
// o processo reiniciar. Ou seja: trocar o prefixo do grupo não tinha efeito
// nenhum na prática. Agora o cache é local a este módulo, atualizado na
// hora em `setGroupPrefix()`, e pode ser pré-carregado do Mongo no boot via
// `hydratePrefixCache()`.
const customPrefixCache = new Map();

/**
 * Retorna o prefixo ativo para o grupo/chat.
 * @param {string} jid
 * @returns {string}
 */
function getGroupPrefix(jid) {
  return customPrefixCache.get(jid) || '!';
}

/**
 * Define um novo prefixo para o grupo/chat: persiste no MongoDB e
 * atualiza o cache em memória na mesma chamada, para que o próximo
 * comando já reconheça o novo prefixo sem precisar reiniciar o bot.
 * @param {string} jid
 * @param {string} novoPrefixo
 */
async function setGroupPrefix(jid, novoPrefixo) {
  if (!isValidGroupPrefix(novoPrefixo)) {
    throw new Error('Prefixo inválido. Use exatamente um número ou símbolo, sem letras ou espaços.');
  }
  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { prefixo: novoPrefixo } },
    { upsert: true, runValidators: true }
  );
  customPrefixCache.set(jid, novoPrefixo);
}

/**
 * Carrega o cache de prefixos customizados a partir do MongoDB. Chamar
 * uma vez no boot do bot, depois de conectar ao Mongo — sem isso, um
 * grupo que já tinha prefixo customizado antes do último restart volta
 * a responder só ao prefixo padrão até alguém rodar o comando de trocar
 * o prefixo de novo.
 */
async function hydratePrefixCache() {
  try {
    const docs = await GrupoConfig.find(
      { prefixo: { $exists: true, $ne: '!' } },
      { idGrupo: 1, prefixo: 1 }
    ).lean();
    for (const doc of docs) {
      if (doc?.idGrupo && isValidGroupPrefix(doc?.prefixo)) {
        customPrefixCache.set(doc.idGrupo, doc.prefixo);
      }
    }
    console.log(`🔤 Prefixos customizados carregados: ${customPrefixCache.size} grupo(s).`);
  } catch (err) {
    console.error('⚠️ Erro ao carregar cache de prefixos:', err.message);
  }
}

/**
 * Verifica se o texto começa com qualquer prefixo válido ou o prefixo customizado do grupo.
 * @param {string} text
 * @param {string} [jid]
 * @returns {boolean}
 */
function isAnyCmd(text, jid) {
  if (!text || typeof text !== 'string') return false;
  const pGroup = jid ? getGroupPrefix(jid) : null;
  const allPrefixes = pGroup ? Array.from(new Set([...DEFAULT_PREFIXES, pGroup])) : DEFAULT_PREFIXES;
  return allPrefixes.some(p => text.startsWith(p));
}

/**
 * Verifica se o texto corresponde ao comando específico com qualquer prefixo válido.
 * Ex: matchCmd('!bot off', 'bot', jid) -> true
 * Ex: matchCmd('.bot off', 'bot', jid) -> true
 * @param {string} rawText
 * @param {string} cmdName
 * @param {string} [jid]
 * @returns {boolean}
 */
function obterPrefixosDoGrupo(jid) {
  const prefixoGrupo = jid ? getGroupPrefix(jid) : null;
  return prefixoGrupo
    ? Array.from(new Set([prefixoGrupo, ...DEFAULT_PREFIXES]))
    : DEFAULT_PREFIXES;
}

/**
 * Devolve o prefixo efetivamente usado num comando, incluindo o prefixo
 * personalizado do grupo. Retorna null quando o texto não é esse comando.
 */
function getCommandPrefix(rawText, cmdName, jid) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  const cleanCmd = String(cmdName || '').toLowerCase().trim();
  if (!cleanCmd) return null;

  const normalizedText = rawText.trimStart().toLowerCase();
  for (const prefix of obterPrefixosDoGrupo(jid)) {
    const target = prefix + cleanCmd;
    if (normalizedText.startsWith(target) &&
        (normalizedText.length === target.length || /\s/u.test(normalizedText[target.length]))) {
      return prefix;
    }
  }
  return null;
}

/** Verifica se o texto corresponde ao comando com prefixo conhecido ou personalizado. */
function matchCmd(rawText, cmdName, jid) {
  return getCommandPrefix(rawText, cmdName, jid) !== null;
}

/** Extrai argumentos usando exatamente o prefixo e o comando encontrados. */
function extractArgs(rawText, cmdName, jid) {
  if (typeof rawText !== 'string' || !rawText.trim()) return '';
  const leadingWhitespace = rawText.length - rawText.trimStart().length;
  const prefix = getCommandPrefix(rawText, cmdName, jid);
  if (!prefix) return rawText.trim();

  const commandLength = prefix.length + String(cmdName || '').trim().length;
  return rawText.slice(leadingWhitespace + commandLength).trim();
}
module.exports = {
  DEFAULT_PREFIXES,
  isValidGroupPrefix,
  getGroupPrefix,
  setGroupPrefix,
  hydratePrefixCache,
  isAnyCmd,
  getCommandPrefix,
  matchCmd,
  extractArgs,
};
