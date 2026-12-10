'use strict';

const crypto = require('node:crypto');
const FigurinhaBanida = require('../../models/FigurinhaBanida');
const { unwrapMessageContent } = require('../../utils/message-content');
const { getAlternateSenderJids } = require('../../utils/identity');
const { isAdmin } = require('./helpers');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');
const { sendNativeFlowList } = require('../utilidade/play-interactive');
const {
  aplicarConsequenciaFigurinha,
  sistemaFigurinhasAtivo,
} = require('./figurinha-consequencia');

const ITENS_POR_PAGINA = 8;
const CODIGO_RE = /^[a-f0-9]{8}$/i;
const HASH_RE = /^[a-f0-9]{64}$/i;

function normalizarHashFigurinha(valor) {
  if (Buffer.isBuffer(valor) || valor instanceof Uint8Array) {
    const bytes = Buffer.from(valor);
    return bytes.length === 32 ? bytes.toString('hex') : null;
  }
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const texto = valor.trim();
  if (HASH_RE.test(texto)) return texto.toLowerCase();
  try {
    const bytes = Buffer.from(texto.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return bytes.length === 32 ? bytes.toString('hex') : null;
  } catch {
    return null;
  }
}

function extrairFigurinhaRespondida(content, msg) {
  const contextos = [
    content?.extendedTextMessage?.contextInfo,
    content?.imageMessage?.contextInfo,
    content?.videoMessage?.contextInfo,
    msg?.message?.extendedTextMessage?.contextInfo,
  ];
  const contexto = contextos.find(item => item?.quotedMessage);
  if (!contexto?.quotedMessage) return null;
  const citado = unwrapMessageContent(contexto.quotedMessage);
  const figurinha = citado?.stickerMessage;
  if (!figurinha) return null;
  const hash = normalizarHashFigurinha(figurinha.fileSha256);
  return hash ? { hash, figurinha } : { hash: null, figurinha };
}

function montarCartao(titulo, linhas = [], opcoes = {}) {
  const corpo = (Array.isArray(linhas) ? linhas : [linhas]).map(linha =>
    String(linha ?? '').replace(/^┋/u, ''),
  );
  return formatarCartaoTicoOrnamentado(titulo, corpo, opcoes);
}

function formatarData(valor) {
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return 'data indisponível';
  return data.toLocaleDateString('pt-BR', {
    timeZone: 'America/Cuiaba',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function gerarCodigoCurto() {
  return crypto.randomBytes(4).toString('hex');
}

async function verificarAdmin(sock, msg, jid) {
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) {
    return { permitido: false, motivo: 'grupo' };
  }
  const remetente = msg?.key?.participant;
  const alternativos = getAlternateSenderJids(msg);
  const permitido = await isAdmin(sock, jid, remetente, alternativos, { forceRefresh: true })
    .catch(() => false);
  return { permitido, motivo: permitido ? null : 'admin' };
}

async function enviarCartao(sock, msg, jid, titulo, linhas, modoInterface = 'tradicional', options = {}) {
  const texto = montarCartao(titulo, linhas, options);
  await sock.sendMessage(jid, { text: texto }, options.quoted === false ? {} : (msg ? { quoted: msg } : {}));
  return true;
}

async function enviarCartaoDesbanir(sock, msg, jid, titulo, linhas) {
  return enviarCartao(sock, msg, jid, titulo, linhas, 'tradicional', {
    ornamento: '⋆｡𖦹°⭒✦⭒°𖦹｡⋆',
  });
}

async function enviarErroDePermissao(sock, msg, jid, motivo) {
  const linhas = motivo === 'grupo'
    ? ['Este comando só pode ser utilizado dentro de um grupo.']
    : ['Apenas administradores deste grupo podem gerir as figurinhas banidas.'];
  return enviarCartao(sock, msg, jid, '⛔ ACESSO NÃO AUTORIZADO', linhas);
}

async function banirFigurinhaPorHash(idGrupo, hashInformado, remetente, nomeAdministrador = null) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
    throw new TypeError('O bloqueio exige um grupo válido.');
  }
  const hash = normalizarHashFigurinha(hashInformado);
  if (!hash) throw new TypeError('O hash da figurinha é inválido.');

  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    try {
      const resultado = await FigurinhaBanida.updateOne(
        { idGrupo, hash },
        {
          $setOnInsert: {
            idGrupo,
            hash,
            codigo: gerarCodigoCurto(),
            banidoPor: remetente,
            nomeAdministrador: nomeAdministrador || null,
          },
        },
        { upsert: true, runValidators: true },
      );
      const registro = await FigurinhaBanida.findOne({ idGrupo, hash }).lean();
      return {
        criada: Number(resultado?.upsertedCount ?? 0) > 0 || Boolean(resultado?.upsertedId),
        registro,
      };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const existente = await FigurinhaBanida.findOne({ idGrupo, hash }).lean();
      if (existente) return { criada: false, registro: existente };
    }
  }
  throw new Error('Não foi possível reservar um código único para esta figurinha.');
}

async function isFigurinhaBanida(idGrupo, fileSha256) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) return false;
  const hash = normalizarHashFigurinha(fileSha256);
  if (!hash) return false;
  return Boolean(await FigurinhaBanida.exists({ idGrupo, hash }));
}

async function moderarFigurinhaBanida(sock, msg, content, jid) {
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) return false;
  try {
    if (!await sistemaFigurinhasAtivo(jid)) return false;
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível consultar o estado do sistema:', error?.message || error);
    return false;
  }
  const atual = unwrapMessageContent(content) || {};
  const figurinha = atual.stickerMessage;
  if (!figurinha?.fileSha256) return false;

  let banida;
  try {
    banida = await isFigurinhaBanida(jid, figurinha.fileSha256);
  } catch (error) {
    console.error('[FigurinhasBanidas] Falha ao consultar lista do grupo:', error?.message || error);
    return false;
  }
  if (!banida) return false;

  let mensagemRemovida = true;
  try {
    await sock.sendMessage(jid, { delete: msg.key });
  } catch (error) {
    mensagemRemovida = false;
    console.error('[FigurinhasBanidas] Não foi possível apagar a figurinha banida:', error?.message || error);
  }

  try {
    await aplicarConsequenciaFigurinha(sock, msg, jid, { mensagemRemovida });
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível aplicar a consequência configurada:', error?.message || error);
  }
  return true;
}

async function handleFigBanir(sock, msg, content, jid, prefix = '/') {
  const acesso = await verificarAdmin(sock, msg, jid);
  if (!acesso.permitido) return enviarErroDePermissao(sock, msg, jid, acesso.motivo);

  const identificada = extrairFigurinhaRespondida(content, msg);
  if (!identificada) {
    return enviarCartao(sock, msg, jid, '🚫 BANIR FIGURINHA', [
      'Responda directamente à figurinha que pretende bloquear.',
      '┋• Depois, envie *' + prefix + 'rmfig*.',
      '┋• Só esta figurinha será bloqueada neste grupo.',
      '┋• Todas as restantes figurinhas continuam permitidas.',
    ]);
  }
  if (!identificada.hash) {
    return enviarCartao(sock, msg, jid, '⚠️ NÃO FOI POSSÍVEL IDENTIFICAR', [
      'O WhatsApp não forneceu o identificador desta figurinha.',
      '┋• Peça para a figurinha ser enviada novamente e tente responder a ela.',
      '┋• Nenhuma alteração foi realizada.',
    ]);
  }

  const remetente = msg?.key?.participant || getAlternateSenderJids(msg)[0] || 'administrador';
  const nome = String(msg?.pushName || '').trim().slice(0, 60) || null;
  try {
    const resultado = await banirFigurinhaPorHash(jid, identificada.hash, remetente, nome);
    if (!resultado.criada) {
      return enviarCartao(sock, msg, jid, 'ℹ️ FIGURINHA JÁ BANIDA', [
        'Esta figurinha já está bloqueada neste grupo.',
        '┋• Código de gestão: *' + String(resultado.registro?.codigo || '').toUpperCase() + '*',
      ]);
    }
    return enviarCartao(sock, msg, jid, '✅ FIGURINHA BANIDA', [
      'A figurinha foi adicionada à lista de bloqueio deste grupo.',
      '┋• Código de gestão: *' + String(resultado.registro?.codigo || '').toUpperCase() + '*',
      '┋• Os próximos envios desta figurinha serão removidos automaticamente.',
      '┋• As restantes figurinhas continuam permitidas.',
    ]);
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível banir figurinha:', error?.message || error);
    return enviarCartao(sock, msg, jid, '⚠️ FALHA AO BANIR', [
      'Não consegui guardar o bloqueio agora.',
      '┋• Nenhuma alteração foi confirmada. Tente novamente.',
    ]);
  }
}

async function localizarBanimento(idGrupo, identificador) {
  if (CODIGO_RE.test(identificador)) {
    return FigurinhaBanida.findOne({ idGrupo, codigo: identificador.toLowerCase() }).lean();
  }
  if (HASH_RE.test(identificador)) {
    return FigurinhaBanida.findOne({ idGrupo, hash: identificador.toLowerCase() }).lean();
  }
  return null;
}

async function handleFigDesbanir(sock, msg, content, jid, args = '', prefix = '/') {
  const acesso = await verificarAdmin(sock, msg, jid);
  if (!acesso.permitido) return enviarErroDePermissao(sock, msg, jid, acesso.motivo);

  try {
    const argumento = String(args || '').trim().split(/\s+/u)[0] || '';
    let registro = argumento ? await localizarBanimento(jid, argumento) : null;

    if (!argumento) {
      const identificada = extrairFigurinhaRespondida(content, msg);
      if (!identificada) {
        return enviarCartaoDesbanir(sock, msg, jid, '✅ DESBANIR FIGURINHA', [
          'Responda à figurinha que pretende desbloquear.',
          '┋• Depois, envie *' + prefix + 'permfig*.',
          '┋• Também pode utilizar o código de gestão apresentado em *' + prefix + 'figbanidas*.',
        ]);
      }
      if (!identificada.hash) {
        return enviarCartaoDesbanir(sock, msg, jid, '⚠️ NÃO FOI POSSÍVEL IDENTIFICAR', [
          'Não consegui ler o identificador desta figurinha.',
          '┋• Nenhum bloqueio foi alterado.',
        ]);
      }
      registro = await localizarBanimento(jid, identificada.hash);
    }

    if (!registro) {
      return enviarCartaoDesbanir(sock, msg, jid, 'ℹ️ FIGURINHA NÃO ENCONTRADA', [
        'Esta figurinha não consta na lista de bloqueio deste grupo.',
        '┋• Consulte *' + prefix + 'figbanidas* para ver os bloqueios actuais.',
      ]);
    }

    const resultado = await FigurinhaBanida.deleteOne({ idGrupo: jid, _id: registro._id });
    if (!Number(resultado?.deletedCount ?? 0)) {
      return enviarCartaoDesbanir(sock, msg, jid, 'ℹ️ BLOQUEIO JÁ REMOVIDO', [
        'Esta figurinha já não consta na lista de bloqueio deste grupo.',
      ]);
    }
    return enviarCartaoDesbanir(sock, msg, jid, '✅ FIGURINHA DESBANIDA', [
      'O bloqueio foi removido deste grupo.',
      '┋• Código de gestão: *' + String(registro.codigo || '').toUpperCase() + '*',
      '┋• A figurinha voltou a ser permitida normalmente.',
    ]);
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível desbanir figurinha:', error?.message || error);
    return enviarCartaoDesbanir(sock, msg, jid, '⚠️ FALHA AO DESBANIR', [
      'Não consegui actualizar a lista de bloqueio agora.',
      '┋• Nenhuma alteração foi confirmada. Tente novamente.',
    ]);
  }
}

function montarLinhasLista(registros, inicio, total, pagina, totalPaginas, prefix) {
  const linhas = [
    '┋• Figurinhas bloqueadas neste grupo: *' + total.toLocaleString('pt-BR') + '*',
    '┋• Página: *' + pagina + '/' + totalPaginas + '*',
    '┋',
  ];
  registros.forEach((registro, indice) => {
    linhas.push(
      '┋• *' + (inicio + indice + 1) + '.* Figurinha — código *' +
      String(registro.codigo || '').toUpperCase() + '*',
    );
    linhas.push('┋  Banida em ' + formatarData(registro.createdAt));
  });
  if (registros.length) {
    linhas.push('┋');
    linhas.push('┋• Responda à figurinha com *' + prefix + 'permfig* ou use *' + prefix + 'permfig CÓDIGO*.');
  }
  return linhas;
}

async function handleFigBanidas(sock, msg, jid, args = '', prefix = '/', modoInterface = 'tradicional') {
  const acesso = await verificarAdmin(sock, msg, jid);
  if (!acesso.permitido) return enviarErroDePermissao(sock, msg, jid, acesso.motivo);

  let total;
  try {
    total = await FigurinhaBanida.countDocuments({ idGrupo: jid });
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível consultar a lista:', error?.message || error);
    return enviarCartao(sock, msg, jid, '⚠️ LISTA INDISPONÍVEL', [
      'Não consegui consultar as figurinhas banidas agora.',
      '┋• Tente novamente dentro de alguns instantes.',
    ]);
  }
  if (!total) {
    return enviarCartao(sock, msg, jid, '🎨 NENHUMA FIGURINHA BANIDA', [
      'Este grupo não possui figurinhas na lista de bloqueio.',
      '┋• Todas as figurinhas estão permitidas normalmente.',
      '┋• Para bloquear uma, responda a ela com *' + prefix + 'rmfig*.',
    ]);
  }

  const paginas = Math.ceil(total / ITENS_POR_PAGINA);
  const numeroInformado = String(args || '').trim().split(/\s+/u)[0] || '1';
  const paginaSolicitada = /^\d{1,6}$/.test(numeroInformado) ? Number(numeroInformado) : 1;
  const pagina = Math.min(Math.max(1, paginaSolicitada), paginas);
  const inicio = (pagina - 1) * ITENS_POR_PAGINA;
  let registros;
  try {
    registros = await FigurinhaBanida.find({ idGrupo: jid })
      .sort({ createdAt: -1, _id: -1 })
      .skip(inicio)
      .limit(ITENS_POR_PAGINA)
      .lean();
  } catch (error) {
    console.error('[FigurinhasBanidas] Não foi possível carregar a lista:', error?.message || error);
    return enviarCartao(sock, msg, jid, '⚠️ LISTA INDISPONÍVEL', [
      'Não consegui carregar as figurinhas banidas agora.',
      '┋• Tente novamente dentro de alguns instantes.',
    ]);
  }

  if (modoInterface === 'interativo') {
    const rows = registros.map((registro, indice) => ({
      title: ('Desbanir figurinha ' + String(inicio + indice + 1)).slice(0, 24),
      description: 'Código ' + String(registro.codigo || '').toUpperCase(),
      id: 'tico:figban:desbanir:' + String(registro.codigo || '').toLowerCase(),
    }));
    if (pagina > 1) {
      rows.push({
        title: '← Página anterior',
        description: 'Voltar à página ' + (pagina - 1),
        id: 'tico:figban:pagina:' + (pagina - 1),
      });
    }
    if (pagina < paginas) {
      rows.push({
        title: 'Próxima página →',
        description: 'Abrir página ' + (pagina + 1),
        id: 'tico:figban:pagina:' + (pagina + 1),
      });
    }
    try {
      const enviado = await sendNativeFlowList(sock, jid, {
        title: 'Tico · Figurinhas banidas',
        subtitle: 'Grupo actual · Página ' + pagina + '/' + paginas,
        bodyText: montarCartao('🚫 FIGURINHAS BANIDAS', montarLinhasLista(registros, inicio, total, pagina, paginas, prefix)),
        footer: 'Tico · Seleccione uma figurinha para desbanir',
        buttonTitle: 'Gerir bloqueios',
        sections: [{ title: 'Bloqueios deste grupo', rows }],
      });
      if (enviado) return true;
    } catch (error) {
      console.warn('[FigurinhasBanidas] Lista interactiva indisponível:', error?.message || error);
    }
  }

  return enviarCartao(
    sock, msg, jid, '🚫 FIGURINHAS BANIDAS',
    montarLinhasLista(registros, inicio, total, pagina, paginas, prefix),
  );
}

function formatarData(valor) {
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return 'data indisponível';
  return data.toLocaleDateString('pt-BR', {
    timeZone: 'America/Cuiaba',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

module.exports = {
  normalizarHashFigurinha,
  isFigurinhaBanida,
  banirFigurinhaPorHash,
  moderarFigurinhaBanida,
  extrairFigurinhaRespondida,
  handleFigBanir,
  handleFigDesbanir,
  handleFigBanidas,
};
