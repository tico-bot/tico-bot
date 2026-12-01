'use strict';

const fs   = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const sharp = require('sharp');
const GrupoConfig = require('../../models/GrupoConfig');
const {
  resolveDisplayName,
  resolvePhoneAndJid,
  getParticipantJids,
  normalizarJidUsuario,
  extrairNumero,
} = require('../../utils/identity');
const { isOwnerIdentity } = require('../extras/_shared');
const { criarEstadoRateLimitGrupo, escolherChaveParticipante } = require('../../utils/group-rate-limits');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');

const {
  somenteGrupo,
  checkAdmin,
  isBotJid,
  getGroupMetadataCached,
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

const CONFIG_RATE_LIMIT_TTL_MS = 15_000;
const PERMISSION_RATE_LIMIT_TTL_MS = 15_000;
const IDENTIDADE_RATE_LIMIT_TTL_MS = 5 * 60_000;

if (!global._ticoGroupRateLimitState) {
  global._ticoGroupRateLimitState = criarEstadoRateLimitGrupo();
}
const estadoRateLimit = global._ticoGroupRateLimitState;
if (!global._slowModeCache) global._slowModeCache = new Map();
if (!global._antiFloodCache) global._antiFloodCache = new Map();
if (!global._rateLimitIdentityCache) global._rateLimitIdentityCache = new Map();
if (!global._rateLimitPermissionCache) global._rateLimitPermissionCache = new Map();
if (!global._rateLimitPermissionWarnings) global._rateLimitPermissionWarnings = new Map();

// Compatibilidade com diagnósticos locais antigos; a lógica usa o estado central.
global._slowModeLastMsg = estadoRateLimit.slowLast;
global._antiFloodMsgs = estadoRateLimit.floodWindows;
global._antiFloodActionLocks = estadoRateLimit.floodActions;

function limparSlowModeDoGrupo(jid) {
  estadoRateLimit.limparSlowModeGrupo(jid);
  global._slowModeCache.delete(jid);
}

function limparAntiFloodDoGrupo(jid) {
  estadoRateLimit.limparAntiFloodGrupo(jid);
  global._antiFloodCache.delete(jid);
}

function limitarInteiro(valor, fallback, minimo, maximo) {
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero)) return fallback;
  return Math.max(minimo, Math.min(maximo, numero));
}

async function obterConfigRateLimit(cache, jid, campos, construir) {
  const agora = Date.now();
  const atual = cache.get(jid);
  if (atual?.promise) return atual.promise;
  if (atual && Number.isFinite(atual.fetchedAt) &&
      agora - atual.fetchedAt < CONFIG_RATE_LIMIT_TTL_MS) {
    return atual;
  }

  const promise = GrupoConfig.findOne({ idGrupo: jid }, campos).lean()
    .then(doc => construir(doc, Date.now()));
  cache.set(jid, { promise, fetchedAt: agora });

  try {
    const config = await promise;
    cache.set(jid, config);
    return config;
  } catch (error) {
    if (cache.get(jid)?.promise === promise) cache.delete(jid);
    throw error;
  }
}

function resolverChaveRateLimit(userJid, alternateJids = []) {
  const valores = [userJid, ...(Array.isArray(alternateJids) ? alternateJids : [alternateJids])]
    .map(normalizarJidUsuario)
    .filter(Boolean);
  const direta = escolherChaveParticipante(userJid, alternateJids, normalizarJidUsuario);
  if (!direta) return null;

  // Só usa os pares PN/LID que o Baileys já entregou. Não consulta o Mongo
  // no caminho de cada mensagem; aliases recebidos juntos ficam ligados no cache.
  const cache = global._rateLimitIdentityCache;
  const agora = Date.now();
  const aliasesRecentes = valores
    .map(alias => cache.get(alias))
    .filter(registro => registro && agora - registro.fetchedAt < IDENTIDADE_RATE_LIMIT_TTL_MS);
  // Quando PN e LID chegam juntos, mantém a chave já usada por qualquer um
  // dos aliases para não criar uma segunda janela para a mesma pessoa.
  const chaveEmCache = aliasesRecentes.find(registro => registro.id)?.id;
  const id = chaveEmCache || direta;

  for (const alias of new Set(valores)) {
    cache.set(alias, { id, fetchedAt: agora });
  }
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return id;
}

function avisarFalhaPermissaoRateLimit(jid, error) {
  const agora = Date.now();
  const ultima = global._rateLimitPermissionWarnings.get(jid) || 0;
  if (agora - ultima < 60_000) return;
  global._rateLimitPermissionWarnings.set(jid, agora);
  console.warn(`[GroupRateLimit] Não foi possível confirmar permissões em ${jid}; Slow Mode/Anti-Flood ficará temporariamente permissivo: ${error?.message || error}`);
}

async function deveIgnorarRateLimit(sock, jid, userJid, botJid, alternateJids = []) {
  if (!userJid || isBotJid(userJid, botJid, alternateJids)) return true;

  const identidadeDireta = escolherChaveParticipante(userJid, alternateJids, normalizarJidUsuario)
    || normalizarJidUsuario(userJid);
  if (!identidadeDireta) return true;

  const permissionCache = global._rateLimitPermissionCache;
  const chaveCache = JSON.stringify([jid, identidadeDireta]);
  const agora = Date.now();
  const emCache = permissionCache.get(chaveCache);
  if (emCache && agora - emCache.fetchedAt < PERMISSION_RATE_LIMIT_TTL_MS) {
    return emCache.ignorar;
  }

  let ignorar = false;
  try {
    if (await isOwnerIdentity(userJid, alternateJids)) {
      ignorar = true;
    } else {
      const metadata = await getGroupMetadataCached(sock, jid);

      // Sem uma lista confiável de participantes, não pune alguém que talvez seja ADM.
      if (!Array.isArray(metadata?.participants)) {
        ignorar = true;
      } else {
        const candidatos = new Set(
          [userJid, ...(Array.isArray(alternateJids) ? alternateJids : [alternateJids])]
            .map(normalizarJidUsuario)
            .filter(Boolean)
        );

        let participante = metadata.participants.find(part =>
          getParticipantJids(part).some(id => candidatos.has(id))
        );

        // Não consulta o Mongo para inferir identidade em tempo real.
        // Se a metadata atual não confirma o participante, aplica fail-open.

        // Identidade não confirmada: fail-open para não bloquear/remover a pessoa errada.
        if (!participante) {
          ignorar = true;
        } else {
          const identidadesParticipante = getParticipantJids(participante);
          ignorar = participante.admin === 'admin' ||
            participante.admin === 'superadmin' ||
            await isOwnerIdentity(participante.id, identidadesParticipante);
        }
      }
    }
  } catch (error) {
    avisarFalhaPermissaoRateLimit(jid, error);
    ignorar = true;
  }

  permissionCache.set(chaveCache, { ignorar, fetchedAt: agora });
  if (permissionCache.size > 20_000) permissionCache.delete(permissionCache.keys().next().value);
  return ignorar;
}

async function handleSlowMode(sock, msg, jid, caption) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'slowmode')) return;

  const arg = String(caption || '').replace(/^[!.,\/#]slowmode\s*/i, '').trim().toLowerCase();

  if (arg === 'off' || arg === '0') {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }, { slowModeAtivo: 1 }).lean();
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
    const cfg = await GrupoConfig.findOne(
      { idGrupo: jid },
      { slowModeAtivo: 1, slowModeSegundos: 1 }
    ).lean();
    if (!cfg?.slowModeAtivo) {
      await sock.sendMessage(jid, { text: 'ℹ️ Slow Mode está *desativado* neste grupo.' }, { quoted: msg });
    } else {
      const segundos = limitarInteiro(cfg.slowModeSegundos, 30, 1, 3600);
      await sock.sendMessage(jid, {
        text: `ℹ️ Slow Mode está *ativo*!\n_Intervalo: 1 mensagem a cada *${segundos}s* por participante. Administradores e o Tico não entram no limite._`,
      }, { quoted: msg });
    }
    return;
  }

  const seg = /^\d+$/.test(arg) ? Number(arg) : NaN;
  if (!Number.isSafeInteger(seg) || seg < 1 || seg > 3600) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'slowmode',
      prefixo: prefixoDoComando(caption, 'slowmode'),
      titulo: 'CONFIGURAR O SLOW MODE',
      descricao: 'Defina o intervalo mínimo entre mensagens enviadas por cada participante.',
      formato: '<segundos>',
      exemplos: ['30', 'status', 'off'],
      observacoes: ['O intervalo aceita de 1 a 3.600 segundos inteiros.', 'Tentativas bloqueadas não reiniciam o cronômetro.', 'Administradores e o Tico são isentos.', 'Use status para consultar e off para desativar.'],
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
    text: `⏱️✅ *Slow Mode ativado!*\n_Intervalo: 1 mensagem a cada *${seg}s* por participante._\n\n_Administradores e o Tico são isentos. Mensagens bloqueadas não renovam o intervalo._`,
  }, { quoted: msg });
}

async function verificarSlowMode(sock, jid, userJid, botJid, alternateJids = []) {
  if (!jid || !jid.endsWith('@g.us') || !userJid) return true;

  const cfg = await obterConfigRateLimit(
    global._slowModeCache,
    jid,
    { slowModeAtivo: 1, slowModeSegundos: 1 },
    (doc, fetchedAt) => ({
      ativo: doc?.slowModeAtivo === true,
      segundos: limitarInteiro(doc?.slowModeSegundos, 30, 1, 3600),
      fetchedAt,
    }),
  );
  if (!cfg.ativo) return true;

  if (await deveIgnorarRateLimit(sock, jid, userJid, botJid, alternateJids)) return true;

  const userKey = await resolverChaveRateLimit(userJid, alternateJids);
  if (!userKey) return true;
  const resultado = estadoRateLimit.verificarSlowMode(jid, userKey, cfg.segundos * 1000);
  return resultado.permitido;
}

// ═══════════════════════════════════════════════════════════════
// ─── !antiflood ───────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAntiFlood(sock, msg, jid, caption) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'antiflood')) return;

  const arg = String(caption || '').replace(/^[!.,\/#]antiflood\s*/i, '').trim().toLowerCase();

  if (arg === 'off') {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }, { antiFloodAtivo: 1 }).lean();
    if (!cfg?.antiFloodAtivo) {
      await sock.sendMessage(jid, { text: '🛡️ O Anti-Flood já está desativado.' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { antiFloodAtivo: false } },
      { upsert: true }
    );
    limparAntiFloodDoGrupo(jid);
    await sock.sendMessage(jid, { text: '🛡️❌ *Anti-Flood desativado!*' }, { quoted: msg });
    return;
  }

  if (arg === 'status') {
    const cfg = await GrupoConfig.findOne(
      { idGrupo: jid },
      { antiFloodAtivo: 1, antiFloodLimite: 1, antiFloodJanelaMs: 1 }
    ).lean();
    if (!cfg?.antiFloodAtivo) {
      await sock.sendMessage(jid, { text: 'ℹ️ Anti-Flood está *desativado* neste grupo.' }, { quoted: msg });
    } else {
      const limite = limitarInteiro(cfg.antiFloodLimite, 5, 2, 50);
      const janelaMs = limitarInteiro(cfg.antiFloodJanelaMs, 10_000, 2000, 24 * 60 * 60 * 1000);
      await sock.sendMessage(jid, {
        text:
          `ℹ️ Anti-Flood está *ativo*!\n` +
          `_Limite: *${limite} mensagens* em *${janelaMs / 1000}s* por participante._\n` +
          `_Administradores e o Tico são isentos. O excesso confirmado gera uma única tentativa de remoção._`,
      }, { quoted: msg });
    }
    return;
  }

  const match = arg.match(/^(\d+)\/(\d+)$/);
  const limite = match ? Number(match[1]) : NaN;
  const segundos = match ? Number(match[2]) : NaN;
  const janela = segundos * 1000;

  if (!Number.isSafeInteger(limite) || !Number.isSafeInteger(segundos) ||
      limite < 2 || limite > 50 || segundos < 2 || segundos > 24 * 60 * 60) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'antiflood',
      prefixo: prefixoDoComando(caption, 'antiflood'),
      titulo: 'CONFIGURAR O ANTI-FLOOD',
      descricao: 'Defina quantas mensagens um participante pode enviar dentro de uma janela deslizante.',
      formato: '<quantidade>/<segundos>',
      exemplos: ['5/10', 'status', 'off'],
      observacoes: [
        'Quantidade permitida: 2 a 50 mensagens inteiras.',
        'Intervalo: de 2 segundos a 24 horas.',
        'A contagem usa uma janela deslizante, não blocos fixos.',
        'Administradores e o Tico são isentos.',
        'Use status para consultar e off para desativar.',
      ],
    });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { antiFloodAtivo: true, antiFloodLimite: limite, antiFloodJanelaMs: janela } },
    { upsert: true }
  );
  limparAntiFloodDoGrupo(jid);
  await sock.sendMessage(jid, {
    text:
      `🛡️✅ *Anti-Flood ativado!*\n` +
      `_Limite: *${limite} mensagens* em *${segundos}s* por participante._\n\n` +
      `_Administradores e o Tico são isentos. Ao ultrapassar o limite, o Tico tenta remover o participante uma única vez por intervalo._`,
  }, { quoted: msg });
}

async function verificarAntiFlood(sock, jid, userJid, botJid, alternateJids = []) {
  if (!jid || !jid.endsWith('@g.us') || !userJid) return false;

  const cfg = await obterConfigRateLimit(
    global._antiFloodCache,
    jid,
    { antiFloodAtivo: 1, antiFloodLimite: 1, antiFloodJanelaMs: 1 },
    (doc, fetchedAt) => ({
      ativo: doc?.antiFloodAtivo === true,
      limite: limitarInteiro(doc?.antiFloodLimite, 5, 2, 50),
      janelaMs: limitarInteiro(doc?.antiFloodJanelaMs, 10_000, 2000, 24 * 60 * 60 * 1000),
      fetchedAt,
    }),
  );
  // Não consulta metadata nem executa qualquer lógica de moderação quando desligado.
  if (!cfg.ativo) return false;

  if (await deveIgnorarRateLimit(sock, jid, userJid, botJid, alternateJids)) return false;

  const userKey = await resolverChaveRateLimit(userJid, alternateJids);
  if (!userKey) return false;
  const resultado = estadoRateLimit.verificarAntiFlood(
    jid,
    userKey,
    cfg.limite,
    cfg.janelaMs,
  );
  return resultado.excedido;
}

async function reivindicarAcaoAntiFlood(jid, userJid, alternateJids = []) {
  const userKey = await resolverChaveRateLimit(userJid, alternateJids);
  if (!userKey) return false;
  return estadoRateLimit.reivindicarAcaoAntiFlood(jid, userKey);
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
  reivindicarAcaoAntiFlood,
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
