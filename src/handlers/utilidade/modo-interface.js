'use strict';

const MODOS_INTERFACE = Object.freeze({
  TRADICIONAL: 'tradicional',
  INTERATIVO: 'interativo',
});

function obterModoInterface(configGrupo) {
  return configGrupo?.modoInterface === MODOS_INTERFACE.INTERATIVO
    ? MODOS_INTERFACE.INTERATIVO
    : MODOS_INTERFACE.TRADICIONAL;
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

function criarTextoModoInterface(modo, prefixo = '/') {
  const interativo = obterModoInterface({ modoInterface: modo }) === MODOS_INTERFACE.INTERATIVO;
  return [
    '🎛️ *MODO DE INTERFACE DO TICO*',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
    'Modo atual: *' + (interativo ? 'INTERATIVO' : 'TRADICIONAL') + '*',
    interativo
      ? 'O /play, PPP, Quiz, lojas, pedidos de relacionamento e Tico Pets já usam botões e listas neste grupo.'
      : 'Os comandos continuam a usar as mensagens tradicionais.',
    '',
    '• *' + prefixo + 'modointerativo* — ativar o modo interativo',
    '• *' + prefixo + 'modotradicional* — voltar ao modo tradicional',
    '• *' + prefixo + 'modomenu* — consultar esta configuração',
    '',
    'A alteração vale apenas para este grupo e pode ser feita por administradores.',
  ].join('\n');
}

module.exports = {
  MODOS_INTERFACE,
  obterModoInterface,
  salvarModoInterface,
  criarTextoModoInterface,
};
