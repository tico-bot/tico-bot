'use strict';

const stringWidth = require('string-width');
const { formatarCartaoTico } = require('../../utils/mensagens');

const MODOS_INTERFACE = Object.freeze({
  TRADICIONAL: 'tradicional',
  INTERATIVO: 'interativo',
});

function obterModoInterface(configGrupo) {
  return configGrupo?.modoInterface === MODOS_INTERFACE.INTERATIVO
    ? MODOS_INTERFACE.INTERATIVO
    : MODOS_INTERFACE.TRADICIONAL;
}

function obterModoInterfaceConversa(configGrupo, isPrivate = false) {
  return isPrivate
    ? MODOS_INTERFACE.INTERATIVO
    : obterModoInterface(configGrupo);
}

async function salvarModoInterface(GrupoConfig, jid, modo) {
  if (!GrupoConfig || typeof GrupoConfig.updateOne !== 'function') {
    throw new TypeError('Modelo GrupoConfig inválido.');
  }
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) {
    throw new TypeError('A configuração de interface exige um grupo válido.');
  }
  if (!Object.values(MODOS_INTERFACE).includes(modo)) {
    throw new TypeError('Modo de interface inválido.');
  }

  return GrupoConfig.updateOne(
    { idGrupo: jid },
    { $set: { modoInterface: modo } },
    { upsert: true, setDefaultsOnInsert: true, runValidators: true }
  );
}

function formatarCartaoModoInterface(titulo, linhas = []) {
  const saida = formatarCartaoTico(titulo, linhas, { margemLargura: 0 }).split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const margemMinima = 1;
  const molduraBase = `┏${'┉'.repeat(margemMinima)}${ornamento}${'┉'.repeat(margemMinima)}┓`;
  const larguraTitulo = stringWidth(`┋✦ ${String(titulo || '').trim()} ✦`);
  const extensao = String(titulo || '').trim() === '🎛️ MODO MENU'
    ? 0
    : Math.ceil(Math.max(0, larguraTitulo - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(margemMinima + extensao);
  const molduraSuperior = `┏${margem}${ornamento}${margem}┓`;
  const molduraInferior = `┗${margem}${ornamento}${margem}┛`;

  saida[0] = molduraSuperior;
  saida[2] = molduraInferior;
  saida[saida.length - 1] = `┋${'━'.repeat(Math.max(1, stringWidth(molduraSuperior) - 1))}`;
  return saida.join('\n');
}

function criarTextoModoInterface(modo, prefixo = '/') {
  const interativo = obterModoInterface({ modoInterface: modo }) === MODOS_INTERFACE.INTERATIVO;
  return formatarCartaoModoInterface('🎛️ MODO MENU', [
    'Modo atual: *' + (interativo ? 'INTERATIVO' : 'TRADICIONAL') + '*',
    interativo
      ? 'O /menu, /play, PPP, Quiz, lojas, pedidos de relacionamento e Tico Pets usam botões e listas neste grupo.'
      : 'Os comandos continuam a usar as mensagens tradicionais.',
    '',
    '• *' + prefixo + 'modointerativo* — ativar o modo interativo',
    '• *' + prefixo + 'modotradicional* — voltar ao modo tradicional',
    '• *' + prefixo + 'modomenu* — consultar esta configuração',
    '',
    'A alteração vale apenas para este grupo e pode ser feita por administradores.',
  ]);
}

module.exports = {
  MODOS_INTERFACE,
  obterModoInterface,
  obterModoInterfaceConversa,
  salvarModoInterface,
  formatarCartaoModoInterface,
  criarTextoModoInterface,
};
