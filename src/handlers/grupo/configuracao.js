'use strict';

const fs   = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const sharp = require('sharp');
const GrupoConfig = require('../../models/GrupoConfig');
const { resolveDisplayName, resolvePhoneAndJid } = require('../../utils/identity');
const { normalizarJid, normalizarJidUsuario, extrairNumero } = require('../../utils/identity');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');

const {
  somenteGrupo,
  checkAdmin,
  isAdmin,
  isBotJid,
  bemVindoGroups,
} = require('./helpers');

// ═══════════════════════════════════════════════════════════════
// ─── !antilink ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAntiLink(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Esse comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'antilink')) return;

  const textoComando = (content.conversation || content.extendedTextMessage?.text || '');
  const arg = textoComando.replace(/^[!.,\/#]antilink\s*/i, '').trim().toLowerCase();
  const cfg     = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const ativo   = cfg?.antiLink === true;

  if (['on', 'ativar', 'ativado'].includes(arg)) {
    if (ativo) {
      await sock.sendMessage(jid, { text: 'O anti-link já tá ativado aqui 😅' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { antiLink: true } },
      { upsert: true }
    );
    try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
    await sock.sendMessage(jid, {
      text: '🔗 Anti-link ativado! Links fora da lista branca serão removidos.'
    }, { quoted: msg });

  } else if (['off', 'desativar', 'desativado'].includes(arg)) {
    if (!ativo) {
      await sock.sendMessage(jid, { text: 'O anti-link já tá desativado 😅' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { antiLink: false } },
      { upsert: true }
    );
    try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
    await sock.sendMessage(jid, { text: '🔗 Anti-link desativado.' }, { quoted: msg });

  } else {
    await sock.sendMessage(jid, {
      text: `🔗 Anti-link tá ${ativo ? '✅ ativado' : '❌ desativado'} aqui.\n\n_!antilink on para ativar_\n_!antilink off para desativar_`,
    }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !autosticker ──────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAutoSticker(sock, msg, content, jid, autoStickerGroups, saveData) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, 'autosticker')) return;

  const textoComando = content.conversation || content.extendedTextMessage?.text || '';
  const arg = textoComando.replace(/^[!.,\/#]autosticker\s*/i, '').trim().toLowerCase();

  if (['on', 'ativar', 'ativado'].includes(arg)) {
    autoStickerGroups.add(jid);
    try { saveData?.(); } catch {}
    await sock.sendMessage(jid, {
      text: '🖼️✅ *Auto-Sticker ATIVADO!*\n_Imagens/vídeos viram figurinhas automaticamente._',
    }, { quoted: msg });
  } else if (['off', 'desativar', 'desativado'].includes(arg)) {
    autoStickerGroups.delete(jid);
    try { saveData?.(); } catch {}
    await sock.sendMessage(jid, { text: '🖼️❌ *Auto-Sticker DESATIVADO!*' }, { quoted: msg });
  } else {
    const status = autoStickerGroups.has(jid) ? '✅ *Ativado*' : '❌ *Desativado*';
    await sock.sendMessage(jid, {
      text: `🖼️ *Auto-Sticker* — ${status}\n\n▸ *!autosticker on* → ativar\n▸ *!autosticker off* → desativar`,
    }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !slowmode ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

if (!global._slowModeLastMsg) global._slowModeLastMsg = new Map();
if (!global._slowModeCache)   global._slowModeCache   = new Map();

function limparSlowModeDoGrupo(jid) {
  const prefixo = `${jid}:`;
  for (const chave of global._slowModeLastMsg.keys()) {
    if (chave.startsWith(prefixo)) global._slowModeLastMsg.delete(chave);
  }
  global._slowModeCache.delete(jid);
}

async function handleSlowMode(sock, msg, jid, caption) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'slowmode')) return;

  const arg = caption.replace(/^[!.,\/#]slowmode\s*/i, '').trim().toLowerCase();

  if (arg === 'off' || arg === '0') {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
    if (!cfg?.slowModeAtivo) {
      await sock.sendMessage(jid, { text: '⏱️ O Slow Mode já está desativado.' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { slowModeAtivo: false } },
      { upsert: true }
    );
    limparSlowModeDoGrupo(jid);
    await sock.sendMessage(jid, { text: '⏱️❌ *Slow Mode desativado!*' }, { quoted: msg });
    return;
  }

  if (arg === 'status') {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
    if (!cfg?.slowModeAtivo) {
      await sock.sendMessage(jid, { text: 'ℹ️ Slow Mode está *desativado* neste grupo.' }, { quoted: msg });
    } else {
      await sock.sendMessage(jid, {
        text: `ℹ️ Slow Mode está *ativo*!\n_Intervalo: 1 mensagem a cada *${cfg.slowModeSegundos}s* por usuário._`,
      }, { quoted: msg });
    }
    return;
  }

  const seg = parseInt(arg, 10);
  if (isNaN(seg) || seg < 1 || seg > 3600) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'slowmode',
      prefixo: prefixoDoComando(caption, 'slowmode'),
      titulo: 'CONFIGURAR O SLOW MODE',
      descricao: 'Defina o intervalo mínimo entre mensagens enviadas por cada participante.',
      formato: '<segundos>',
      exemplos: ['30', 'status', 'off'],
      observacoes: ['O intervalo aceita de 1 a 3.600 segundos.', 'Use status para consultar e off para desativar.'],
    });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { slowModeAtivo: true, slowModeSegundos: seg } },
    { upsert: true }
  );
  limparSlowModeDoGrupo(jid);
  await sock.sendMessage(jid, {
    text: `⏱️✅ *Slow Mode ativado!*\n_Intervalo: 1 mensagem a cada *${seg}s* por usuário._`,
  }, { quoted: msg });
}

async function verificarSlowMode(jid, userJid) {
  const agora = Date.now();
  let cfgCache = global._slowModeCache.get(jid);

  if (!cfgCache || agora - cfgCache.fetchedAt > 60_000) {
    const doc = await GrupoConfig.findOne({ idGrupo: jid }, { slowModeAtivo: 1, slowModeSegundos: 1 }).lean();
    cfgCache = {
      ativo:     doc?.slowModeAtivo    ?? false,
      segundos:  doc?.slowModeSegundos ?? 30,
      fetchedAt: agora,
    };
    global._slowModeCache.set(jid, cfgCache);
  }

  if (!cfgCache.ativo) return true;

  if (!global._slowModeLastMsg) global._slowModeLastMsg = new Map();
  const chave  = `${jid}:${normalizarJidUsuario(userJid) || String(userJid || '')}`;
  const ultimo = global._slowModeLastMsg.get(chave) || 0;

  if (agora - ultimo < cfgCache.segundos * 1000) return false;
  global._slowModeLastMsg.set(chave, agora);
  return true;
}

// ═══════════════════════════════════════════════════════════════
// ─── !antiflood ───────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

if (!global._antiFloodMsgs)        global._antiFloodMsgs        = new Map();
if (!global._antiFloodUltimaLimp)  global._antiFloodUltimaLimp  = new Map();
if (!global._antiFloodCache)       global._antiFloodCache        = new Map();

async function handleAntiFlood(sock, msg, jid, caption) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'antiflood')) return;

  const arg = caption.replace(/^[!.,\/#]antiflood\s*/i, '').trim().toLowerCase();

  if (arg === 'off') {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
    if (!cfg?.antiFloodAtivo) {
      await sock.sendMessage(jid, { text: '🛡️ O Anti-Flood já está desativado.' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { antiFloodAtivo: false } },
      { upsert: true }
    );
    global._antiFloodMsgs.delete(jid);
    global._antiFloodCache.delete(jid);
    await sock.sendMessage(jid, { text: '🛡️❌ *Anti-Flood desativado!*' }, { quoted: msg });
    return;
  }

  if (arg === 'status') {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
    if (!cfg?.antiFloodAtivo) {
      await sock.sendMessage(jid, { text: 'ℹ️ Anti-Flood está *desativado* neste grupo.' }, { quoted: msg });
    } else {
      await sock.sendMessage(jid, {
        text:
          `ℹ️ Anti-Flood está *ativo*!\n` +
          `_Limite: *${cfg.antiFloodLimite} msgs* a cada *${cfg.antiFloodJanelaMs / 1000}s*._`,
      }, { quoted: msg });
    }
    return;
  }

  const match  = arg.match(/^(\d+)\/(\d+)$/);
  const limite = match ? parseInt(match[1], 10) : NaN;
  const janela = match ? parseInt(match[2], 10) * 1000 : NaN;

  if (!Number.isSafeInteger(limite) || !Number.isSafeInteger(janela) || limite < 2 || limite > 50 || janela < 2000 || janela > 24 * 60 * 60 * 1000) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'antiflood',
      prefixo: prefixoDoComando(caption, 'antiflood'),
      titulo: 'CONFIGURAR O ANTI-FLOOD',
      descricao: 'Defina quantas mensagens um participante pode enviar dentro de um intervalo.',
      formato: '<quantidade>/<segundos>',
      exemplos: ['5/10', 'status', 'off'],
      observacoes: ['Quantidade permitida: 2 a 50 mensagens.', 'Intervalo: de 2 segundos a 24 horas.', 'Use status para consultar e off para desativar.'],
    });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { antiFloodAtivo: true, antiFloodLimite: limite, antiFloodJanelaMs: janela } },
    { upsert: true }
  );
  global._antiFloodMsgs.delete(jid);
  global._antiFloodCache.delete(jid);
  await sock.sendMessage(jid, {
    text:
      `🛡️✅ *Anti-Flood ativado!*\n` +
      `_Limite: *${limite} msgs* a cada *${janela / 1000}s*._\n` +
      `_Quem ultrapassar será removido automaticamente!_`,
  }, { quoted: msg });
}

async function verificarAntiFlood(sock, jid, userJid, botJid, alternateJids = []) {
  if (isBotJid(userJid, botJid, alternateJids)) return false;
  if (await isAdmin(sock, jid, userJid, alternateJids).catch(() => false)) return false;

  const agora = Date.now();
  let cfgCache = global._antiFloodCache.get(jid);

  if (!cfgCache || agora - cfgCache.fetchedAt > 60_000) {
    const doc = await GrupoConfig.findOne(
      { idGrupo: jid },
      { antiFloodAtivo: 1, antiFloodLimite: 1, antiFloodJanelaMs: 1 }
    ).lean();
    cfgCache = {
      ativo:     doc?.antiFloodAtivo    ?? false,
      limite:    doc?.antiFloodLimite   ?? 5,
      janelaMs:  doc?.antiFloodJanelaMs ?? 10000,
      fetchedAt: agora,
    };
    global._antiFloodCache.set(jid, cfgCache);
  }

  if (!cfgCache.ativo) return false;

  const ultimaLimp = global._antiFloodUltimaLimp.get(jid) || 0;
  if (agora - ultimaLimp > 5 * 60 * 1000) {
    const msgsGrupo = global._antiFloodMsgs.get(jid);
    if (msgsGrupo) {
      for (const [uid, timestamps] of msgsGrupo.entries()) {
        const filtrado = timestamps.filter(t => agora - t < cfgCache.janelaMs);
        if (filtrado.length === 0) msgsGrupo.delete(uid);
        else msgsGrupo.set(uid, filtrado);
      }
    }
    global._antiFloodUltimaLimp.set(jid, agora);
  }

  if (!global._antiFloodMsgs.has(jid)) global._antiFloodMsgs.set(jid, new Map());
  const msgsGrupo = global._antiFloodMsgs.get(jid);
  // Usa a identidade base para que sufixos de dispositivo não permitam
  // contornar o limite com outra representação do mesmo JID.
  const userKey = normalizarJidUsuario(userJid) || String(userJid || '');
  const lista = (msgsGrupo.get(userKey) || []).filter(t => agora - t < cfgCache.janelaMs);
  lista.push(agora);
  msgsGrupo.set(userKey, lista);

  return lista.length > cfgCache.limite;
}

// ═══════════════════════════════════════════════════════════════
// ─── BOAS-VINDAS (foto ou texto, persistido no MongoDB) ────────
// ═══════════════════════════════════════════════════════════════

const LIMITE_MSG_BOAS_VINDAS = 5000;
const IMAGENS_BOAS_VINDAS_PADRAO = ['imagejoin.jpg', 'imagejoin2.jpg', 'imagejoin3.jpg'];

function extrairArgumentosBoasVindas(caption, comando) {
  const texto = String(caption || '');
  const variantes = {
    boasvindas: ['boasvindas', 'bv'],
    boasvindastexto: ['boasvindastexto', 'bvtexto'],
    legendaboasvindas: ['legendaboasvindas', 'legendabv'],
    legendaboasvindastexto: ['legendaboasvindastexto', 'legendabvtexto'],
  };

  for (const nome of (variantes[comando] || [comando])) {
    const prefixoComando = new RegExp('^[!.,/#]' + nome + '(?:\\s+|$)', 'i');
    const resultado = texto.match(prefixoComando);
    if (resultado) return texto.slice(resultado[0].length).trim();
  }
  return texto.trim();
}

function substituirMarcadoresBoasVindas(template, numero, nomeGrupo, descricao, nomeDisplay = '') {
  const mencao = numero ? '@' + numero : 'novo membro';
  return String(template || '')
    .replace(/#numerodele#/gi, mencao)
    .replace(/#nomedogp#/gi, nomeGrupo || 'este grupo')
    .replace(/#descri(?:ç|c)(?:ã|a)o#/gi, descricao || 'Descrição não definida.')
    .replace(/\{nome\}/gi, nomeDisplay || mencao);
}

async function handleToggleBoasVindas(sock, msg, jid, caption, tipo) {
  const comando = tipo === 'foto' ? 'boasvindas' : 'boasvindastexto';
  if (!jid || !jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Esse comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, comando)) return;

  const args = extrairArgumentosBoasVindas(caption, comando);
  const argsLower = args.toLowerCase();
  const campoAtivo = tipo === 'foto' ? 'boasVindasFotoAtivo' : 'boasVindasTextoAtivo';
  const campoOutro = tipo === 'foto' ? 'boasVindasTextoAtivo' : 'boasVindasFotoAtivo';
  const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const estadoAtual = cfg?.[campoAtivo] === true;

  if (['ajuda', 'help'].includes(argsLower)) {
    await sock.sendMessage(jid, {
      text:
        '👋 *BOAS-VINDAS DO TICO*\n\n' +
        '1️⃣ *Com foto:* *!boasvindas* (alterna ativado/desativado)\n' +
        '2️⃣ *Só texto:* *!boasvindastexto* (alterna ativado/desativado)\n\n' +
        '📝 Configure a mensagem que será enviada:\n' +
        '• *!legendaboasvindas [mensagem]* — modo com foto\n' +
        '• *!legendaboasvindastexto [mensagem]* — modo só texto\n\n' +
        '🖼️ Para trocar o fundo, envie uma foto e responda a ela com *!fundoboasvindas*.\n\n' +
        '✨ *Marcadores:*\n' +
        '• *#numerodele#* — menciona quem entrou\n' +
        '• *#nomedogp#* — nome do grupo\n' +
        '• *#descrição#* — descrição do grupo\n\n' +
        '📌 *Exemplo:*\n' +
        '*!legendaboasvindas E aí, #numerodele#! Seja bem-vindo(a) ao grupo #nomedogp#! Regras: #descrição#*\n\n' +
        '⚠️ Em grupos muito movimentados, muitas entradas seguidas podem fazer o WhatsApp limitar ou bloquear o envio por spam. Use com moderação.',
    }, { quoted: msg });
    return;
  }

  if (argsLower === 'status') {
    await sock.sendMessage(jid, {
      text: '👋 Boas-vindas ' + (tipo === 'foto' ? 'com foto' : 'só texto') +
        ' está ' + (estadoAtual ? '*ATIVADO* ✅' : '*DESATIVADO* ❌') + '.',
    }, { quoted: msg });
    return;
  }

  let novoEstado;
  if (['on', 'ativar', 'ativado'].includes(argsLower)) {
    novoEstado = true;
  } else if (['off', 'desativar', 'desativado'].includes(argsLower)) {
    novoEstado = false;
  } else if (!args) {
    novoEstado = !estadoAtual;
  } else {
    const comandoUsado = tipo === 'foto' ? 'boasvindas' : 'boasvindastexto';
    await enviarAjudaTico(sock, msg, jid, {
      comando: comandoUsado,
      prefixo: prefixoDoComando(caption, comandoUsado),
      titulo: 'CONFIGURAR BOAS-VINDAS',
      descricao: 'Controle o envio automático de boas-vindas neste grupo.',
      formato: 'on | off | status',
      exemplos: ['on', 'off', 'status'],
      observacoes: ['Use o comando sem argumentos para alternar a configuração.', 'Com o modo ativado, personalize o texto com o comando de legenda correspondente.'],
      relacionados: [prefixoDoComando(caption, comandoUsado) + (tipo === 'foto' ? 'legendaboasvindas <mensagem>' : 'legendaboasvindastexto <mensagem>')],
    });
    return;
  }

  const atualizacao = { [campoAtivo]: novoEstado, bemVindoAtivo: false };
  // Os dois formatos são alternativas: ativar um desativa o outro para não duplicar saudações.
  if (novoEstado) {
    atualizacao[campoOutro] = false;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: atualizacao },
    { upsert: true }
  );

  if (novoEstado) {
    const campoMensagem = tipo === 'foto' ? 'boasVindasFotoMensagem' : 'boasVindasTextoMensagem';
    const temMensagem = Boolean(cfg?.[campoMensagem] && cfg[campoMensagem].trim());
    const instrucao = tipo === 'foto'
      ? '!legendaboasvindas [sua mensagem]'
      : '!legendaboasvindastexto [sua mensagem]';
    await sock.sendMessage(jid, {
      text: '✅ Boas-vindas ' + (tipo === 'foto' ? 'com foto' : 'só texto') + ' ativado!' +
        (temMensagem ? '' : '\n\n⚠️ Agora configure o texto com:\n*' + instrucao + '*') +
        (tipo === 'foto' ? '\n\n🖼️ Para definir a foto de fundo, responda a uma imagem com *!fundoboasvindas*.' : '') +
        '\n\nUse o mesmo comando sem argumentos para desativar.',
    }, { quoted: msg });
  } else {
    await sock.sendMessage(jid, {
      text: '❌ Boas-vindas ' + (tipo === 'foto' ? 'com foto' : 'só texto') + ' desativado.',
    }, { quoted: msg });
  }
}

async function handleBoasVindasFoto(sock, msg, jid, caption) {
  return handleToggleBoasVindas(sock, msg, jid, caption, 'foto');
}

async function handleBoasVindasTexto(sock, msg, jid, caption) {
  return handleToggleBoasVindas(sock, msg, jid, caption, 'texto');
}

async function handleLegendaBoasVindas(sock, msg, jid, caption, tipo) {
  const comando = tipo === 'foto' ? 'legendaboasvindas' : 'legendaboasvindastexto';
  if (!jid || !jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Esse comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, comando)) return;

  const mensagem = extrairArgumentosBoasVindas(caption, comando);
  if (!mensagem) {
    await enviarAjudaTico(sock, msg, jid, {
      comando,
      prefixo: prefixoDoComando(caption, comando),
      titulo: tipo === 'foto' ? 'PERSONALIZAR BOAS-VINDAS COM FOTO' : 'PERSONALIZAR BOAS-VINDAS EM TEXTO',
      descricao: 'Escreva a mensagem que o Tico enviará quando alguém entrar no grupo.',
      formato: '<sua mensagem>',
      exemplos: ['Olá, #numerodele#! Seja bem-vindo(a) ao #nomedogp#!'],
      observacoes: ['Marcadores: #numerodele# menciona quem entrou; #nomedogp# mostra o nome do grupo; #descrição# insere a descrição.', 'O limite é de 5.000 caracteres.'],
      relacionados: [prefixoDoComando(caption, comando) + 'fundoboasvindas (responda a uma foto)'],
    });
    return;
  }
  if (mensagem.length > LIMITE_MSG_BOAS_VINDAS) {
    await sock.sendMessage(jid, {
      text: '⚠️ A mensagem pode ter no máximo ' + LIMITE_MSG_BOAS_VINDAS + ' caracteres.',
    }, { quoted: msg });
    return;
  }

  const campoMensagem = tipo === 'foto' ? 'boasVindasFotoMensagem' : 'boasVindasTextoMensagem';
  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { [campoMensagem]: mensagem } },
    { upsert: true }
  );

  await sock.sendMessage(jid, {
    text: '✅ Mensagem de boas-vindas ' + (tipo === 'foto' ? 'com foto' : 'só texto') +
      ' salva!\n\nPrévia do texto:\n' + mensagem,
  }, { quoted: msg });
}

async function handleLegendaBoasVindasFoto(sock, msg, jid, caption) {
  return handleLegendaBoasVindas(sock, msg, jid, caption, 'foto');
}

async function handleLegendaBoasVindasTexto(sock, msg, jid, caption) {
  return handleLegendaBoasVindas(sock, msg, jid, caption, 'texto');
}

function obterConteudoMensagem(msg) {
  return msg?.message?.ephemeralMessage?.message ||
    msg?.message?.viewOnceMessage?.message ||
    msg?.message?.viewOnceMessageV2?.message ||
    msg?.message ||
    {};
}

async function handleFundoBoasVindas(sock, msg, jid) {
  if (!jid || !jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Esse comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'fundoboasvindas')) return;

  const conteudo = obterConteudoMensagem(msg);
  const contexto = conteudo.extendedTextMessage?.contextInfo ||
    conteudo.imageMessage?.contextInfo ||
    conteudo.viewOnceMessage?.message?.imageMessage?.contextInfo;
  const citado = contexto?.quotedMessage || {};
  const imagem = conteudo.imageMessage ||
    citado.imageMessage ||
    citado.viewOnceMessage?.message?.imageMessage ||
    citado.viewOnceMessageV2?.message?.imageMessage;

  if (!imagem) {
    const textoComando = msg?.message?.conversation || msg?.message?.extendedTextMessage?.text || '';
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'fundoboasvindas',
      prefixo: prefixoDoComando(textoComando, 'fundoboasvindas'),
      titulo: 'DEFINIR A FOTO DE BOAS-VINDAS',
      descricao: 'Escolha a imagem de fundo que acompanhará as mensagens de boas-vindas.',
      formato: '(responder a uma foto)',
      exemplos: ['envie uma foto ao grupo e responda a ela com o comando'],
      observacoes: ['O Tico precisa conseguir baixar a imagem enviada.', 'A alteração afeta apenas o modo de boas-vindas com foto.'],
      relacionados: [prefixoDoComando(textoComando, 'fundoboasvindas') + 'boasvindas on'],
    });
    return;
  }

  try {
    const stream = await downloadContentFromMessage(imagem, 'image');
    const partes = [];
    for await (const parte of stream) partes.push(Buffer.from(parte));
    const original = Buffer.concat(partes);
    if (!original.length) throw new Error('A imagem recebida está vazia.');

    // Reduz e converte a imagem para evitar documentos enormes no MongoDB.
    const fundo = await sharp(original)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();

    if (fundo.length > 4 * 1024 * 1024) {
      throw new Error('A foto ficou grande demais após a compressão. Tente uma foto menor.');
    }

    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { boasVindasFotoFundo: fundo.toString('base64') } },
      { upsert: true }
    );
    await sock.sendMessage(jid, {
      text: '✅ Foto de fundo das boas-vindas atualizada! Ela será usada no modo com foto.',
    }, { quoted: msg });
  } catch (err) {
    console.error('[handleFundoBoasVindas] Erro:', err.message);
    await sock.sendMessage(jid, {
      text: '❌ Não consegui salvar essa foto. Tente responder a uma imagem comum (não figurinha) com *!fundoboasvindas*.',
    }, { quoted: msg });
  }
}

async function processarBemVindo(sock, jid, novoMembro, nomeDisplay, participantAliases = []) {
  try {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid })
      .select('+boasVindasFotoFundo')
      .lean();

    const modoFoto = cfg?.boasVindasFotoAtivo === true;
    const modoTexto = cfg?.boasVindasTextoAtivo === true;
    const modoLegado = !modoFoto && !modoTexto && cfg?.bemVindoAtivo === true;
    if (!modoFoto && !modoTexto && !modoLegado) return;

    const meta = await sock.groupMetadata(jid).catch(() => null);
    const idsParticipante = [...new Set([novoMembro, ...participantAliases]
      .map(value => normalizarJidUsuario(value))
      .filter(Boolean))];
    const phoneInfo = await resolvePhoneAndJid(novoMembro, sock);
    const pnJid = idsParticipante.find(value => value.endsWith('@s.whatsapp.net'))
      || phoneInfo.pnJid
      || (normalizarJidUsuario(novoMembro)?.endsWith('@s.whatsapp.net') ? normalizarJidUsuario(novoMembro) : null);
    // Dígitos de LID não são telefone. Só usamos @número quando há PN confirmado.
    const numero = pnJid ? extrairNumero(pnJid) : '';
    const mencoes = numero ? [pnJid] : [];
    const nomeResolvido = await resolveDisplayName(novoMembro, sock, {}, {
      candidateJids: idsParticipante,
      preferredName: nomeDisplay,
      fallback: 'novo membro',
    });
    const nomeGrupo = meta?.subject || 'este grupo';
    const descricao = meta?.desc || 'Descrição não definida.';

    if (modoLegado) {
      const mensagemBase = cfg?.bemVindoMensagem || '👋 Bem-vindo(a) ao grupo, {nome}!';
      const mensagem = substituirMarcadoresBoasVindas(mensagemBase, numero, nomeGrupo, descricao, nomeResolvido);
      const audioImageDir = path.join(__dirname, '..', '..', '..', 'Audio-Image');
      const nomeImagem = IMAGENS_BOAS_VINDAS_PADRAO[Math.floor(Math.random() * IMAGENS_BOAS_VINDAS_PADRAO.length)];
      const caminhoImagem = path.join(audioImageDir, nomeImagem);
      if (fs.existsSync(caminhoImagem)) {
        await sock.sendMessage(jid, {
          image: fs.readFileSync(caminhoImagem),
          caption: mensagem,
          ...(mencoes.length ? { mentions: mencoes } : {}),
        });
      } else {
        await sock.sendMessage(jid, { text: mensagem, ...(mencoes.length ? { mentions: mencoes } : {}) });
      }
      return;
    }

    const mensagemBase = modoFoto ? cfg?.boasVindasFotoMensagem : cfg?.boasVindasTextoMensagem;
    if (!mensagemBase || !mensagemBase.trim()) {
      console.warn('[processarBemVindo] Boas-vindas ativas sem mensagem configurada para ' + jid + '.');
      return;
    }
    const mensagem = substituirMarcadoresBoasVindas(mensagemBase, numero, nomeGrupo, descricao, nomeResolvido);

    if (modoFoto) {
      let imagemBuffer = null;
      if (cfg?.boasVindasFotoFundo) {
        imagemBuffer = Buffer.from(cfg.boasVindasFotoFundo, 'base64');
      } else {
        const audioImageDir = path.join(__dirname, '..', '..', '..', 'Audio-Image');
        const nomeImagem = IMAGENS_BOAS_VINDAS_PADRAO[Math.floor(Math.random() * IMAGENS_BOAS_VINDAS_PADRAO.length)];
        const caminhoImagem = path.join(audioImageDir, nomeImagem);
        if (fs.existsSync(caminhoImagem)) imagemBuffer = fs.readFileSync(caminhoImagem);
      }

      if (imagemBuffer) {
        await sock.sendMessage(jid, {
          image: imagemBuffer,
          caption: mensagem,
          ...(mencoes.length ? { mentions: mencoes } : {}),
        });
        return;
      }
    }

    await sock.sendMessage(jid, { text: mensagem, mentions: [novoMembro] });
  } catch (e) {
    console.error('[processarBemVindo] Erro ao enviar:', e.message);
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !fechar / !abrir ──────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleFecharAbrir(sock, msg, jid, fechar) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, fechar ? 'fechar' : 'abrir')) return;

  try {
    await sock.groupSettingUpdate(jid, fechar ? 'announcement' : 'not_announcement');
    await sock.sendMessage(jid, {
      text: fechar
        ? '🔒 *Grupo fechado!* Apenas admins podem enviar mensagens.'
        : '🔓 *Grupo aberto!* Todos podem enviar mensagens.',
    }, { quoted: msg });
  } catch (err) {
    console.error('[handleFecharAbrir] Erro:', err.message);
    await sock.sendMessage(jid, { text: '❌ Não consegui alterar as configurações. O *Tico Bot precisa ser administrador do grupo* para fechar ou abrir o grupo.' }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !bot on/off ───────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleBotToggle(sock, msg, jid, args, isAdminUser) {
  if (!somenteGrupo(jid)) {
    return sock.sendMessage(jid, { text: '⚠️ Esse comando só funciona em grupos.' }, { quoted: msg });
  }

  if (!isAdminUser) {
    return sock.sendMessage(jid, { text: '❌ Apenas admins podem usar esse comando.' }, { quoted: msg });
  }

  const acao = (args || '').trim().toLowerCase();
  if (!['on', 'off'].includes(acao)) {
    return sock.sendMessage(jid, {
      text:
        '🤖 *Bot on/off*\n\n' +
        '▸ *!bot on* — ligar o bot neste grupo\n' +
        '▸ *!bot off* — desligar o bot neste grupo\n\n' +
        '_Apenas admins podem usar este comando._',
    }, { quoted: msg });
  }

  const ativo    = acao === 'on';
  const cfgAtual = await GrupoConfig.findOne({ idGrupo: jid }).lean();

  const jaAtivo = cfgAtual ? cfgAtual.botAtivo !== false : true;

  if (ativo && jaAtivo) {
    return sock.sendMessage(jid, {
      text: '🤖 O bot já está *ligado* neste grupo!\n_Use *!bot off* para desligar._',
    }, { quoted: msg });
  }

  if (!ativo && !jaAtivo) {
    return sock.sendMessage(jid, {
      text: '🔕 O bot já está *desligado* neste grupo!\n_Use *!bot on* para ligar._',
    }, { quoted: msg });
  }

  try {
    const CarteiraGrupoModel = require('../../models/CarteiraGrupo');
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { idGrupo: jid, botAtivo: ativo } },
      { upsert: true }
    );
    // O roteador guarda botAtivo em cache por 60s. Sem invalidar aqui,
    // /bot on/off salva no Mongo, mas o grupo continua no estado antigo.
    try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}

    await CarteiraGrupoModel.updateMany(
      { idGrupo: jid },
      { $set: { 'config.botAtivo': ativo, botAtivo: ativo } }
    );
  } catch (err) {
    console.error('[handleBotToggle] Erro ao atualizar GrupoConfig:', err.message);
    return sock.sendMessage(jid, {
      text: '❌ Erro ao salvar configuração. Tente novamente.',
    }, { quoted: msg });
  }

  if (ativo) {
    return sock.sendMessage(jid, {
      text: '✅ *Bot ligado neste grupo!* Estou de volta, pode mandar comandos. 🤖',
    }, { quoted: msg });
  } else {
    return sock.sendMessage(jid, {
      text:
        '🔕 *Bot desligado neste grupo!*\n\n' +
        'Não responderei mais comandos neste grupo.\n' +
        '_Use *!bot on* para reativar._',
    }, { quoted: msg });
  }
}

module.exports = {
  handleAntiLink,
  handleAutoSticker,
  handleSlowMode,
  verificarSlowMode,
  handleAntiFlood,
  verificarAntiFlood,
  handleBoasVindasFoto,
  handleBoasVindasTexto,
  handleLegendaBoasVindasFoto,
  handleLegendaBoasVindasTexto,
  handleFundoBoasVindas,
  extrairArgumentosBoasVindas,
  substituirMarcadoresBoasVindas,
  processarBemVindo,
  handleBotToggle,
  handleFecharAbrir,
};
