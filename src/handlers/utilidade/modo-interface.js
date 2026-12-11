'use strict';

const stringWidth = require('string-width');
const { formatarCartaoTico } = require('../../utils/mensagens');

const MODOS_INTERFACE = Object.freeze({
  INTERATIVO: 'interativo',
});

// A preferência legada do banco é ignorada: toda conversa usa a interface interativa.
function obterModoInterface() {
  return MODOS_INTERFACE.INTERATIVO;
}

function obterModoInterfaceConversa() {
  return MODOS_INTERFACE.INTERATIVO;
}

async function salvarModoInterface(GrupoConfig, jid, modo) {
  if (!GrupoConfig || typeof GrupoConfig.updateOne !== 'function') {
    throw new TypeError('Modelo GrupoConfig inválido.');
  }
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) {
    throw new TypeError('A configuração de interface exige um grupo válido.');
  }
  if (modo !== MODOS_INTERFACE.INTERATIVO) {
    throw new TypeError('O modo tradicional foi removido. Apenas a interface interativa está disponível.');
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

function criarTextoModoInterface(_modo, prefixo = '/') {
  return formatarCartaoModoInterface('🎛️ MODO MENU', [
    'Modo atual: *INTERATIVO*',
    'A navegação interativa é obrigatória. Os menus do Tico usam botões e listas neste grupo.',
    '',
    '• *' + prefixo + 'modointerativo* — reafirmar a interface interativa',
    '• *' + prefixo + 'modomenu* — consultar esta configuração',
    '',
    'O modo interativo fica ativo por padrão para todos os grupos.',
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
