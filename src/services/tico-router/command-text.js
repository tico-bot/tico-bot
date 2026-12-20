'use strict';

const FALLBACK_PREFIXES = Object.freeze(['!', '.', '/', ',']);

function createCommandTextTools(prefixes) {
  const validPrefixes = Array.isArray(prefixes) && prefixes.length
    ? prefixes
    : FALLBACK_PREFIXES;

  function isAnyCmd(text) {
    return validPrefixes.some(prefix => text.startsWith(prefix));
  }

  // A mensagem formada apenas por caracteres de prefixo não contém comando.
  function isPrefixOnly(text) {
    const value = String(text || '').trim();
    return value.length > 0 && [...value].every(character => validPrefixes.includes(character));
  }

  // Lowercase only the command token; preserve the arguments exactly.
  function normalizeCommandCaption(text, customPrefix = null) {
    const value = String(text || '').trim();
    const custom = typeof customPrefix === 'string' ? customPrefix : '';
    const prefix = custom && !validPrefixes.includes(custom) && value.startsWith(custom)
      ? '!'
      : validPrefixes.find(candidate => value.startsWith(candidate));
    if (!prefix) return value;

    const originalPrefix = custom && !validPrefixes.includes(custom) && value.startsWith(custom)
      ? custom
      : prefix;
    const remainder = value.slice(originalPrefix.length);
    const whitespaceAt = remainder.search(/\s/);
    const commandLength = whitespaceAt === -1 ? remainder.length : whitespaceAt;
    if (!commandLength) return value;

    const commandToken = remainder.slice(0, commandLength);
    return prefix + commandToken.toLowerCase() + remainder.slice(commandLength);
  }

  function matchCmd(raw, cmdName) {
    const normalizedRaw = String(raw || '').toLowerCase();
    const normalizedName = String(cmdName || '').toLowerCase();
    return validPrefixes.some(prefix => normalizedRaw === prefix + normalizedName);
  }

  function matchCmdStart(raw, cmdName) {
    const normalizedRaw = String(raw || '').toLowerCase();
    const normalizedName = String(cmdName || '').toLowerCase();
    return validPrefixes.some(prefix => normalizedRaw.startsWith(prefix + normalizedName));
  }

  return {
    VALID_PREFIXES: validPrefixes,
    isAnyCmd,
    isPrefixOnly,
    normalizeCommandCaption,
    matchCmd,
    matchCmdStart,
  };
}

module.exports = {
  FALLBACK_PREFIXES,
  createCommandTextTools,
};
