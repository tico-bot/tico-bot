'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const Usuario = require('../../models/Usuario');
const { getAlternateSenderJids, normalizarJidUsuario } = require('../../utils/identity');
const { normalizeJidBase, isBotJid } = require('./helpers');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');
const { verificarPermissaoGestaoFigurinhas } = require('./figurinha-permissoes');

const CAMPO_MODO = 'figurinhaBanidaConsequencia';
const CAMPO_SISTEMA_ATIVO = 'figurinhaBanidaAtiva';
const MODOS = Object.freeze({
  ADVERTENCIA: 'advertencia',
  BANIMENTO: 'banimento',
});
const LIMITE_ADVERTENCIAS = 3;

function formatarCartao(titulo, linhas) {
  return formatarCartaoTicoOrnamentado(titulo, linhas);
}

async function enviarCartao(sock, jid, titulo, linhas, options = {}) {
  await sock.sendMessage(jid, {
    text: formatarCartao(titulo, linhas),
    ...(options.mentions?.length ? { mentions: options.mentions } : {}),
  }, options.quoted ? { quoted: options.quoted } : {});
}

async function obterModoConsequencia(idGrupo) {
  const config = await GrupoConfig.findOne({ idGrupo })
    .select(CAMPO_MODO)
    .lean();
  return config?.[CAMPO_MODO] === MODOS.BANIMENTO
    ? MODOS.BANIMENTO
    : MODOS.ADVERTENCIA;
}

async function sistemaFigurinhasAtivo(idGrupo) {
  const config = await GrupoConfig.findOne({ idGrupo })
    .select(CAMPO_SISTEMA_ATIVO)
    .lean();
  // Documentos antigos não possuem este campo e continuam activos por padrão.
  return config?.[CAMPO_SISTEMA_ATIVO] !== false;
}

async function configurarSistemaFigurinhas(sock, msg, idGrupo, ativo, prefix = '!') {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
    return enviarCartao(sock, idGrupo || msg?.key?.remoteJid, '⚠️ COMANDO DE GRUPO', [
      'Este comando só pode ser utilizado dentro de um grupo.',
    ], { quoted: msg });
  }
  if (typeof ativo !== 'boolean') throw new TypeError('O estado do sistema deve ser booleano.');

  const acesso = await verificarPermissaoGestaoFigurinhas({
    sock, msg, jid: idGrupo, command: 'fig', operation: 'manage',
  });
  if (!acesso.permitido) {
    return enviarCartao(sock, idGrupo, '⛔ ACESSO NÃO AUTORIZADO', [
      'Apenas administradores ou moderadores autorizados deste grupo podem ligar ou desligar a fiscalização de figurinhas.',
    ], { quoted: msg });
  }

  try {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo },
      { $set: { [CAMPO_SISTEMA_ATIVO]: ativo } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
    );
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível alterar o estado do sistema:', error?.message || error);
    return enviarCartao(sock, idGrupo, '⚠️ FALHA NA CONFIGURAÇÃO', [
      'Não consegui guardar o estado da fiscalização de figurinhas.',
      'A configuração anterior foi mantida. Tente novamente mais tarde.',
    ], { quoted: msg });
  }

  return enviarCartao(
    sock,
    idGrupo,
    ativo ? '✅ FISCALIZAÇÃO DE FIGURINHAS ACTIVADA' : '⏸️ FISCALIZAÇÃO DE FIGURINHAS DESACTIVADA',
    ativo
      ? [
        'A fiscalização de figurinhas banidas voltou a funcionar neste grupo.',
        'A lista de bloqueio e o modo de consequência anteriores foram mantidos.',
        'Utilize *' + prefix + 'fig off* para desligar novamente.',
      ]
      : [
        'O Tico deixou de remover figurinhas banidas e de aplicar advertências ou banimentos por elas.',
        'A lista de figurinhas bloqueadas foi preservada e não foi apagada.',
        'Utilize *' + prefix + 'fig on* para reactivar a fiscalização.',
      ],
    { quoted: msg },
  );
}

async function configurarConsequencia(sock, msg, idGrupo, modo, prefix = '!') {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
    return enviarCartao(sock, idGrupo || msg?.key?.remoteJid, '⚠️ COMANDO DE GRUPO', [
      'Este comando só pode ser utilizado dentro de um grupo.',
    ], { quoted: msg });
  }
  if (![MODOS.ADVERTENCIA, MODOS.BANIMENTO].includes(modo)) {
    throw new TypeError('Modo de consequência inválido.');
  }

  const comando = modo === MODOS.BANIMENTO ? 'figban' : 'figadv';
  const acesso = await verificarPermissaoGestaoFigurinhas({
    sock, msg, jid: idGrupo, command: comando, operation: 'manage',
  });
  if (!acesso.permitido) {
    return enviarCartao(sock, idGrupo, '⛔ ACESSO NÃO AUTORIZADO', [
      'Apenas administradores ou moderadores autorizados deste grupo podem alterar a consequência das figurinhas banidas.',
    ], { quoted: msg });
  }

  try {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo },
      { $set: { [CAMPO_MODO]: modo } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
    );
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível alterar a consequência do grupo:', error?.message || error);
    return enviarCartao(sock, idGrupo, '⚠️ FALHA NA CONFIGURAÇÃO', [
      'Não consegui guardar a consequência das figurinhas banidas.',
      'A configuração anterior foi mantida. Tente novamente mais tarde.',
    ], { quoted: msg });
  }

  const linhas = modo === MODOS.BANIMENTO
    ? [
      'Consequência definida: *BANIMENTO IMEDIATO*.',
      'Quem enviar uma figurinha bloqueada será removido do grupo.',
      'Utilize *' + prefix + 'figadv* para voltar ao modo de advertências.',
    ]
    : [
      'Consequência definida: *ADVERTÊNCIA*.',
      'Cada envio de figurinha bloqueada acrescenta uma advertência.',
      'Ao atingir *3/3*, o participante será removido do grupo.',
      'Utilize *' + prefix + 'figban* para activar o banimento imediato.',
    ];
  return enviarCartao(
    sock,
    idGrupo,
    modo === MODOS.BANIMENTO ? '🚫 BANIMENTO IMEDIATO ACTIVADO' : '⚠️ MODO DE ADVERTÊNCIA ACTIVADO',
    linhas,
    { quoted: msg },
  );
}

function obterAutor(msg, sock) {
  const autorOriginal = msg?.key?.participant;
  const alternativos = getAlternateSenderJids(msg);
  const candidatos = [...new Set([autorOriginal, ...alternativos]
    .filter(value => typeof value === 'string' && value.includes('@'))
    .map(value => normalizarJidUsuario(value))
    .filter(Boolean))];
  const jidPN = candidatos.find(value => value.endsWith('@s.whatsapp.net'));
  const jidBanco = jidPN || candidatos[0] || null;
  const bot = isBotJid(autorOriginal, sock?.user?.id, alternativos);
  return {
    autorOriginal,
    jidBanco,
    alternativos,
    bot,
    base: normalizeJidBase(autorOriginal || jidBanco),
    nome: String(msg?.pushName || sock?.getName?.(autorOriginal) || '').trim(),
  };
}

function confirmarRemocao(resposta, alvo) {
  const entradas = Array.isArray(resposta)
    ? resposta
    : resposta && typeof resposta === 'object'
      ? [resposta]
      : [];
  const alvoNormalizado = normalizarJidUsuario(alvo);
  const entrada = entradas.find(item => {
    const ids = [item?.jid, item?.id, item?.participant]
      .filter(value => typeof value === 'string')
      .map(value => normalizarJidUsuario(value))
      .filter(Boolean);
    return alvoNormalizado && ids.includes(alvoNormalizado);
  }) || (entradas.length === 1 ? entradas[0] : null);
  return String(entrada?.status ?? '') === '200';
}

async function removerParticipante(sock, idGrupo, autorOriginal) {
  const resposta = await sock.groupParticipantsUpdate(idGrupo, [autorOriginal], 'remove');
  return confirmarRemocao(resposta, autorOriginal);
}

async function notificarRemocao(sock, msg, idGrupo, autor, titulo, motivo, sucesso) {
  const nome = autor.nome || (autor.base ? '@' + autor.base : 'Participante');
  await enviarCartao(sock, idGrupo, titulo, [
    sucesso
      ? '*' + nome + '* foi removido do grupo.'
      : 'Não foi possível remover *' + nome + '*.',
    motivo,
    sucesso
      ? 'O WhatsApp confirmou a remoção.'
      : 'Verifique se o Tico é administrador do grupo e se o participante pode ser removido.',
  ], { quoted: msg, mentions: autor.autorOriginal ? [autor.autorOriginal] : [] });
}

async function aplicarConsequenciaFigurinha(sock, msg, idGrupo, { mensagemRemovida = true } = {}) {
  const autor = obterAutor(msg, sock);
  if (!autor.autorOriginal || !autor.jidBanco || autor.bot) {
    console.warn('[FigurinhasBanidas] Não foi possível identificar um participante válido para aplicar a consequência.');
    return { ignorada: true };
  }

  const modo = await obterModoConsequencia(idGrupo);
  const detalheFalhaMensagem = mensagemRemovida
    ? null
    : '⚠️ O Tico identificou a figurinha banida, mas não conseguiu apagar a mensagem.';

  if (modo === MODOS.BANIMENTO) {
    try {
      const removido = await removerParticipante(sock, idGrupo, autor.autorOriginal);
      await notificarRemocao(
        sock, msg, idGrupo, autor,
        removido ? '🚫 PARTICIPANTE BANIDO' : '⚠️ FALHA NO BANIMENTO',
        'Motivo: envio de uma figurinha bloqueada neste grupo.',
        removido,
      );
      if (detalheFalhaMensagem) {
        await enviarCartao(sock, idGrupo, '⚠️ MENSAGEM NÃO REMOVIDA', [detalheFalhaMensagem]);
      }
      return { modo, removido };
    } catch (error) {
      console.error('[FigurinhasBanidas] Falha ao banir participante:', error?.message || error);
      await notificarRemocao(
        sock, msg, idGrupo, autor, '⚠️ FALHA NO BANIMENTO',
        'Motivo: envio de uma figurinha bloqueada neste grupo.',
        false,
      );
      return { modo, removido: false, erro: error };
    }
  }

  const groupKey = idGrupo.replace(/\./g, '_');
  try {
    const usuario = await Usuario.findOneAndUpdate(
      { idWhatsApp: autor.jidBanco },
      { $inc: { ['warnings.' + groupKey]: 1 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
    const atual = Number(usuario?.warnings?.get?.(groupKey) ?? usuario?.warnings?.[groupKey] ?? 0);

    if (atual >= LIMITE_ADVERTENCIAS) {
      let removido = false;
      try {
        removido = await removerParticipante(sock, idGrupo, autor.autorOriginal);
      } catch (error) {
        console.error('[FigurinhasBanidas] Falha na remoção após três advertências:', error?.message || error);
      }
      if (removido) {
        await Usuario.updateOne(
          { idWhatsApp: autor.jidBanco },
          { $unset: { ['warnings.' + groupKey]: '' } },
        );
      }
      await notificarRemocao(
        sock, msg, idGrupo, autor,
        removido ? '🚫 LIMITE DE ADVERTÊNCIAS ATINGIDO' : '⚠️ LIMITE DE ADVERTÊNCIAS ATINGIDO',
        'Motivo: acumular *' + LIMITE_ADVERTENCIAS + ' advertências no grupo*, incluindo o envio de figurinhas bloqueadas.',
        removido,
      );
      if (detalheFalhaMensagem) {
        await enviarCartao(sock, idGrupo, '⚠️ MENSAGEM NÃO REMOVIDA', [detalheFalhaMensagem]);
      }
      return { modo, advertencias: atual, removido };
    }

    const restantes = LIMITE_ADVERTENCIAS - atual;
    const nome = autor.nome || (autor.base ? '@' + autor.base : 'Participante');
    const linhas = [
      'Participante: *' + nome + '*.',
      'Advertências acumuladas no grupo: *' + atual + '/' + LIMITE_ADVERTENCIAS + '*.',
      'Mais *' + restantes + '* para a remoção do grupo.',
      'A figurinha foi bloqueada neste grupo.',
    ];
    if (detalheFalhaMensagem) linhas.push(detalheFalhaMensagem);
    await enviarCartao(
      sock, idGrupo, atual === 1 ? '⚠️ PRIMEIRA ADVERTÊNCIA' : '⚠️ SEGUNDA ADVERTÊNCIA',
      linhas,
      { quoted: msg, mentions: autor.autorOriginal ? [autor.autorOriginal] : [] },
    );
    return { modo, advertencias: atual, removido: false };
  } catch (error) {
    console.error('[FigurinhasBanidas] Falha ao registar advertência:', error?.message || error);
    await enviarCartao(sock, idGrupo, '⚠️ FALHA NA ADVERTÊNCIA', [
      'O Tico identificou uma figurinha bloqueada, mas não conseguiu registar a advertência.',
      'Nenhuma advertência foi confirmada. Tente novamente mais tarde.',
      ...(detalheFalhaMensagem ? [detalheFalhaMensagem] : []),
    ], { quoted: msg });
    return { modo, erro: error };
  }
}

module.exports = {
  MODOS,
  LIMITE_ADVERTENCIAS,
  obterModoConsequencia,
  sistemaFigurinhasAtivo,
  configurarSistemaFigurinhas,
  configurarConsequencia,
  aplicarConsequenciaFigurinha,
};
