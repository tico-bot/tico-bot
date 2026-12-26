'use strict';

const fs   = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const GrupoConfig = require('../../models/GrupoConfig');
const {
  obterDataHoraLocal,
  obterProximaMudancaAutomatica,
  criarLinhasProximaMudanca,
} = require('./autofechar');
const { getGroupAccessStatus } = require('../../services/tico-group-access-policy');
const {
  resolveDisplayName,
  resolvePhoneAndJid,
  getParticipantJids,
  normalizarJidUsuario,
  extrairNumero,
} = require('../../utils/identity');
const { isOwnerIdentity } = require('../extras/_shared');
const { criarEstadoRateLimitGrupo, escolherChaveParticipante } = require('../../utils/group-rate-limits');
const antiFloodPolicy = require('../../utils/anti-flood-policy');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');
const {
  formatarCartaoTico,
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
} = require('../../utils/mensagens');

const {
  somenteGrupo,
  checkAdmin,
  isBotJid,
  getGroupMetadataCached,
  bemVindoGroups,
} = require('./helpers');
const {
  handleModerationFilterConfig,
  getContentFilterDefinition,
  CONTENT_FILTER_COMMANDS,
} = require('./moderacao-filtros');

// ═══════════════════════════════════════════════════════════════
// ─── !antilink ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleContentFilter(sock, msg, content, jid, command) {
  const filtro = getContentFilterDefinition(command);
  if (!filtro) return false;
  return handleModerationFilterConfig(sock, msg, content, jid, filtro);
}

async function handleAntiLink(sock, msg, content, jid) {
  return handleModerationFilterConfig(sock, msg, content, jid, {
    command: 'antilink', title: 'Anti-Link', icone: '🔗',
    activeField: 'antiLink', modeField: 'antiLinkMode', defaultMode: 'adv_del',
  });
}

async function handleAntiLinkGp(sock, msg, content, jid) {
  return handleModerationFilterConfig(sock, msg, content, jid, {
    command: 'antilinkgp', title: 'Anti-Link de Grupos', icone: '🌐',
    activeField: 'antiLinkGp', legacyActiveField: 'antiLink',
    modeField: 'antiLinkGpMode', defaultMode: 'ban',
  });
}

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
  antiFloodPolicy.limparGrupo(jid);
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
    try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
    await sock.sendMessage(jid, { text: '🛡️❌ *Anti-Flood desativado!*' }, { quoted: msg });
    return;
  }

  if (arg === 'status') {
    const cfg = await GrupoConfig.findOne(
      { idGrupo: jid },
      { antiFloodAtivo: 1, antiFloodLimite: 1, antiFloodJanelaMs: 1 }
    ).lean();
    const limite = limitarInteiro(cfg?.antiFloodLimite, 5, 5, 50);
    const janelaMs = limitarInteiro(cfg?.antiFloodJanelaMs, 10_000, 5_000, 60_000);
    const prefixo = prefixoDoComando(caption, 'antiflood') || '!';
    await sock.sendMessage(jid, {
      text:
        '🛡️ *Anti-Flood*\n' +
        'Estado: ' + (cfg?.antiFloodAtivo ? '✅ Ativado' : '❌ Desativado') + '\n' +
        'Limite base: *' + limite + ' mensagens em ' + (janelaMs / 1000) + 's* por participante\n' +
        'Figurinhas: *mínimo de 10 por janela*\n' +
        'Outras mídias: *mínimo de 8 por janela*\n' +
        'Total geral: *mínimo de 12 por janela*\n' +
        'Isenções: *Administradores e o Tico*\n' +
        'Consequência: *Primeiro excesso: aviso; reincidência: restrição de 60 segundos; persistência: remoção.*\n\n' +
        'Configurar: *' + prefixo + 'antiflood <quantidade>/<segundos>*\n' +
        'Consultar: *' + prefixo + 'antiflood status*\n' +
        'Desativar: *' + prefixo + 'antiflood off*',
    }, { quoted: msg });
    return;
  }
  const match = arg.match(/^(\d+)\/(\d+)$/);
  const limite = match ? Number(match[1]) : NaN;
  const segundos = match ? Number(match[2]) : NaN;
  const janela = segundos * 1000;

  if (!Number.isSafeInteger(limite) || !Number.isSafeInteger(segundos) ||
      limite < 5 || limite > 50 || segundos < 5 || segundos > 60) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'antiflood',
      prefixo: prefixoDoComando(caption, 'antiflood'),
      titulo: 'CONFIGURAR O ANTI-FLOOD',
      descricao: 'Defina quantas mensagens um participante pode enviar numa janela curta de detecção de rajadas.',
      formato: '<quantidade>/<segundos>',
      exemplos: ['8/10', 'status', 'off'],
      observacoes: [
        'Quantidade permitida: 5 a 50 mensagens inteiras.',
        'Janela: de 5 a 60 segundos; valores maiores são limitados a 60 segundos.',
        'Figurinhas têm margem mínima de 10 envios por janela; mídias, 8.',
        'Administradores e o Tico são isentos.',
        'Primeira violação gera aviso; reincidência, restrição temporária; flood persistente, remoção.',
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
  try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
  await sock.sendMessage(jid, {
    text:
      `🛡️✅ *Anti-Flood ativado!*\n` +
      `_Limite: *${limite} mensagens* em *${segundos}s* por participante._\n\n` +
      `_Administradores e o Tico são isentos. A primeira violação gera aviso; a reincidência aplica restrição de 60 segundos; a persistência pode levar à remoção._`,
  }, { quoted: msg });
}

async function verificarAntiFlood(sock, jid, userJid, botJid, alternateJids = [], tipoMensagem = 'texto') {
  if (!jid || !jid.endsWith('@g.us') || !userJid) return false;

  const cfg = await obterConfigRateLimit(
    global._antiFloodCache,
    jid,
    { antiFloodAtivo: 1, antiFloodLimite: 1, antiFloodJanelaMs: 1 },
    (doc, fetchedAt) => ({
      ativo: doc?.antiFloodAtivo === true,
      limite: limitarInteiro(doc?.antiFloodLimite, 5, 5, 50),
      janelaMs: limitarInteiro(doc?.antiFloodJanelaMs, 10_000, 5_000, 60_000),
      fetchedAt,
    }),
  );
  // Não consulta metadata nem executa qualquer lógica de moderação quando desligado.
  if (!cfg.ativo) return false;

  if (await deveIgnorarRateLimit(sock, jid, userJid, botJid, alternateJids)) return false;

  const userKey = await resolverChaveRateLimit(userJid, alternateJids);
  if (!userKey) return false;
  const tipo = ['figurinha', 'midia', 'texto'].includes(tipoMensagem) ? tipoMensagem : 'texto';
  const limiteAplicado = tipo === 'figurinha'
    ? Math.max(cfg.limite, 10)
    : tipo === 'midia' ? Math.max(cfg.limite, 8) : cfg.limite;
  const chaveTipo = userKey + ':' + tipo;
  const resultadoTipo = estadoRateLimit.verificarAntiFlood(
    jid,
    chaveTipo,
    limiteAplicado,
    cfg.janelaMs,
  );
  const resultadoGeral = estadoRateLimit.verificarAntiFlood(
    jid,
    userKey + ':geral',
    Math.max(cfg.limite, 12),
    cfg.janelaMs,
  );
  return resultadoTipo.excedido || resultadoGeral.excedido;
}

async function reivindicarAcaoAntiFlood(jid, userJid, alternateJids = []) {
  const userKey = await resolverChaveRateLimit(userJid, alternateJids);
  if (!userKey) return false;
  return estadoRateLimit.reivindicarAcaoAntiFlood(jid, userKey);
}

// ═══════════════════════════════════════════════════════════════
// ─── BOAS-VINDAS (vídeo com legenda, configuração no MongoDB) ─
// ═══════════════════════════════════════════════════════════════

const LIMITE_MSG_BOAS_VINDAS = 5000;

const MENSAGEM_BOAS_VINDAS_PADRAO = compactarCabecalhoCartaoTico(
  formatarCartaoTico('CHEGOU GENTE NOVA', [
    '👋 E aí, #numerodele#!',
    'Chega mais! Agora você faz parte do *#nomedogp#*!',
    '',
    'APRESENTE-SE À COMUNIDADE',
    '📸 Uma foto em visualização única, se estiver à vontade;',
    '📝 Seu nome;',
    '🎂 Sua idade;',
    '📍 Sua cidade/estado.',
    '',
    'Compartilhe apenas o que se sentir confortável.',
    'Aproveite o grupo e participe! 🤝',
  ], { icone: '👋', categoria: 'COMUNIDADE', incluirCabecalhoCategoria: false })
);

function obterEstadoBoasVindas(cfg) {
  const habilitado = cfg?.boasVindas !== false;
  if (!habilitado) {
    return { ativo: false, foto: false, texto: false, legado: false };
  }

  const foto = cfg?.boasVindasFotoAtivo === true;
  const legado = !foto &&
    cfg?.bemVindoAtivo === true &&
    cfg?.boasVindasTextoAtivo !== true;
  const texto = !foto && !legado;

  return { ativo: foto || texto || legado, foto, texto, legado };
}

function obterMensagemBoasVindas(cfg, tipo) {
  const campo = tipo === 'foto' ? 'boasVindasFotoMensagem' : 'boasVindasTextoMensagem';
  const personalizada = cfg?.[campo];
  return typeof personalizada === 'string' && personalizada.trim()
    ? personalizada
    : MENSAGEM_BOAS_VINDAS_PADRAO;
}

let videoBoasVindasBuffer = null;
let videoBoasVindasCarregado = false;

function obterVideoBoasVindasBuffer() {
  if (videoBoasVindasCarregado) return videoBoasVindasBuffer;
  videoBoasVindasCarregado = true;

  const caminho = path.join(__dirname, '..', '..', '..', 'Audio-Image', 'mensagemboasvindas.mp4');
  try {
    if (fs.existsSync(caminho)) {
      videoBoasVindasBuffer = fs.readFileSync(caminho);
    } else {
      console.warn('[Boas-vindas] Vídeo padrão não encontrado:', caminho);
    }
  } catch (err) {
    console.warn('[Boas-vindas] Não foi possível carregar o vídeo:', err.message);
  }

  return videoBoasVindasBuffer;
}

async function enviarBoasVindasComVideo(sock, jid, mensagem, { mentions = [], midiaPersonalizada = null } = {}) {
  const opcoesMencao = mentions.length ? { mentions } : {};

  // Uma mídia personalizada substitui integralmente o vídeo e a legenda padrão.
  if (midiaPersonalizada?.buffer) {
    const caption = String(mensagem || '');
    if (midiaPersonalizada.tipo === 'image') {
      await sock.sendMessage(jid, {
        image: midiaPersonalizada.buffer,
        ...(caption ? { caption } : {}),
        ...opcoesMencao,
      });
      return;
    }

    await sock.sendMessage(jid, {
      video: midiaPersonalizada.buffer,
      mimetype: midiaPersonalizada.mimetype || 'video/mp4',
      ...(caption ? { caption } : {}),
      ...(midiaPersonalizada.gif ? { gifPlayback: true } : {}),
      ...opcoesMencao,
    });
    return;
  }

  const video = obterVideoBoasVindasBuffer();
  if (video) {
    try {
      await sock.sendMessage(jid, {
        video,
        mimetype: 'video/mp4',
        caption: mensagem,
        ...opcoesMencao,
      });
      return;
    } catch (err) {
      console.error('[Boas-vindas] Falha ao enviar o vídeo padrão; usando mensagem alternativa:', err.message);
    }
  }

  await sock.sendMessage(jid, { text: mensagem, ...opcoesMencao });
}

function extrairArgumentosBoasVindas(caption, comando) {
  const texto = String(caption || '');
  const variantes = {
    bv: ['bv', 'boasvindas'],
    bvtexto: ['bvtexto', 'boasvindastexto'],
    legendabv: ['legendabv', 'legendaboasvindas'],
    legendabvtexto: ['legendabvtexto'],
  };

  for (const nome of (variantes[comando] || [comando])) {
    const prefixoComando = new RegExp('^[!.,/#]' + nome + '(?:\\s+|$)', 'i');
    const resultado = texto.match(prefixoComando);
    if (resultado) return texto.slice(resultado[0].length).trim();
  }
  return texto.trim();
}

function obterMencaoBoasVindas(novoMembro, participantAliases = [], phoneInfo = {}) {
  const ids = [...new Set([novoMembro, ...participantAliases]
    .map(value => normalizarJidUsuario(value))
    .filter(Boolean))];
  const pnJid = normalizarJidUsuario(phoneInfo.pnJid) ||
    ids.find(value => value.endsWith('@s.whatsapp.net'));
  const lidJid = normalizarJidUsuario(phoneInfo.lidJid) ||
    ids.find(value => value.endsWith('@lid'));
  const jid = pnJid || lidJid || null;
  const numero = jid ? extrairNumero(jid) : '';
  return {
    jid: numero ? jid : null,
    numero,
    mentions: numero ? [jid] : [],
  };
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
  const comando = tipo === 'foto' ? 'bv' : 'bvtexto';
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
  const estadoBoasVindas = obterEstadoBoasVindas(cfg);
  const estadoAtual = tipo === 'foto'
    ? estadoBoasVindas.foto
    : (estadoBoasVindas.texto || estadoBoasVindas.legado);

  if (['ajuda', 'help'].includes(argsLower)) {
    await sock.sendMessage(jid, {
      text:
        '👋 *BOAS-VINDAS DO TICO*\n\n' +
        '1️⃣ *Padrão:* o Tico envia o vídeo com a mensagem na legenda.\n' +
        '*!bv on/off/status* - ativar ou desativar as boas-vindas.\n' +
        '3️⃣ *!bvtexto on/off/status* — controlar o modo de texto compat?vel.\n\n' +
        '📝 Personalize a legenda quando quiser:\n' +
        '• *!legendabv [mensagem]* — legenda alternativa\n' +
        '• *!legendabvtexto [mensagem]* — legenda personalizada\n\n' +
        '🎨 Para substituir o padrão, envie uma imagem, vídeo ou GIF e responda com *!fundobv*. A mídia personalizada substitui o vídeo padrão.\n' +
        '📝 Defina a legenda personalizada com *!legendabvtexto [mensagem]*.\n\n' +
        'Para remover personalizacoes e voltar ao padrao, use *!bvpadrao*.\n\n' +
        '✨ *Marcadores:*\n' +
        '• *{nome}* — nome de quem entrou\n' +
        '• *#numerodele#* — menciona quem entrou\n' +
        '• *#nomedogp#* — nome do grupo\n' +
        '• *#descrição#* — descrição do grupo\n\n' +
        '📌 *Exemplo:*\n' +
        '*!legendabvtexto Olá, {nome}! Seja bem-vindo(a) ao #nomedogp#!*\n\n' +
        '⚠️ Em grupos muito movimentados, muitas entradas seguidas podem fazer o WhatsApp limitar ou bloquear o envio por spam. Use com moderação.',
    }, { quoted: msg });
    return;
  }

  if (argsLower === 'status') {
    await sock.sendMessage(jid, {
      text: '👋 Boas-vindas em vídeo está ' +
        (estadoAtual ? '*ATIVADO* ✅' : '*DESATIVADO* ❌') + '.',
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
    const comandoUsado = tipo === 'foto' ? 'bv' : 'bvtexto';
    await enviarAjudaTico(sock, msg, jid, {
      comando: comandoUsado,
      prefixo: prefixoDoComando(caption, comandoUsado),
      titulo: 'CONFIGURAR BOAS-VINDAS',
      descricao: 'Controle o envio automático de boas-vindas neste grupo.',
      formato: 'on | off | status',
      exemplos: ['on', 'off', 'status'],
      observacoes: ['O modo texto já fica ativo por padrão; use "off" para desativar as boas-vindas.', 'Use "on" para escolher o formato e personalize a mensagem com o comando de legenda correspondente.'],
      relacionados: [prefixoDoComando(caption, comandoUsado) + (tipo === 'foto' ? 'legendabv <mensagem>' : 'legendabvtexto <mensagem>')],
    });
    return;
  }

  // Texto e foto são formatos alternativos. "off" desativa o sistema inteiro.
  const atualizacao = novoEstado
    ? { boasVindas: true, [campoAtivo]: true, [campoOutro]: false, bemVindoAtivo: false }
    : {
        boasVindas: false,
        boasVindasFotoAtivo: false,
        boasVindasTextoAtivo: false,
        bemVindoAtivo: false,
      };

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: atualizacao },
    { upsert: true }
  );

  if (novoEstado) {
    const campoMensagem = tipo === 'foto' ? 'boasVindasFotoMensagem' : 'boasVindasTextoMensagem';
    const temMensagem = Boolean(cfg?.[campoMensagem] && cfg[campoMensagem].trim());
    const instrucao = tipo === 'foto'
      ? '!legendabv [sua mensagem]'
      : '!legendabvtexto [sua mensagem]';
    await sock.sendMessage(jid, {
      text: '✅ Boas-vindas ativadas! O padrão usa somente o vídeo.' +
        (temMensagem
          ? ''
          : '\n\n💬 O Tico usará a mensagem padrão até que um administrador personalize.\nPara trocar o texto: *' + instrucao + '*') +
        '\n\nUse *off* para desativar as boas-vindas.',
    }, { quoted: msg });
  } else {
    await sock.sendMessage(jid, {
      text: '❌ Boas-vindas automáticas desativadas neste grupo.\n\nUse *on* para ativar novamente.',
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
  const comando = tipo === 'foto' ? 'legendabv' : 'legendabvtexto';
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
      titulo: 'PERSONALIZAR A LEGENDA DO VÍDEO',
      descricao: 'Escreva a mensagem que o Tico enviará quando alguém entrar no grupo.',
      formato: '<sua mensagem>',
      exemplos: ['Olá, #numerodele#! Seja bem-vindo(a) ao #nomedogp#!'],
      observacoes: ['Marcadores: #numerodele# menciona quem entrou; #nomedogp# mostra o nome do grupo; #descrição# insere a descrição.', 'O limite é de 5.000 caracteres. Com mídia personalizada, essa legenda substitui a legenda padrão.'],
      relacionados: [prefixoDoComando(caption, comando) + 'bv status'],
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
    text: '✅ Legenda das boas-vindas em vídeo salva!\n\nPrévia do texto:\n' + mensagem,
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

function criarAtualizacaoBoasVindasPadrao() {
  return {
    $unset: {
      boasVindasFotoMensagem: 1,
      boasVindasTextoMensagem: 1,
      bemVindoMensagem: 1,
      boasVindasFotoFundo: 1,
      boasVindasMidia: 1,
      boasVindasMidiaTipo: 1,
      boasVindasMidiaMime: 1,
    },
    $set: { boasVindasMidiaGif: false },
  };
}

async function handleRestaurarBoasVindasPadrao(sock, msg, jid) {
  if (!jid || !jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '?? Esse comando s? funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'bvpadrao')) return;

  try {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      criarAtualizacaoBoasVindasPadrao(),
      { upsert: true }
    );

    await sock.sendMessage(jid, {
      text: '*Boas-vindas padrao restauradas!*\n\nO Tico voltara a enviar o video padrao com a mensagem original. A midia e as legendas personalizadas foram removidas. O estado de ativacao das boas-vindas nao foi alterado.',
    }, { quoted: msg });
  } catch (err) {
    console.error('[handleRestaurarBoasVindasPadrao] Erro:', err.message);
    await sock.sendMessage(jid, {
      text: 'Nao consegui restaurar as boas-vindas padrao: ' + err.message,
    }, { quoted: msg });
  }
}

async function handleFundoBoasVindas(sock, msg, jid) {
  if (!jid || !jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Esse comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'fundobv')) return;

  const desembrulhar = value =>
    value?.ephemeralMessage?.message ||
    value?.viewOnceMessage?.message ||
    value?.viewOnceMessageV2?.message ||
    value || {};
  const conteudo = desembrulhar(msg?.message);
  const contexto = conteudo.extendedTextMessage?.contextInfo ||
    conteudo.imageMessage?.contextInfo ||
    conteudo.videoMessage?.contextInfo;
  const citado = desembrulhar(contexto?.quotedMessage);
  const candidatos = [conteudo, citado];
  let midia = null;
  let tipo = null;

  for (const candidato of candidatos) {
    if (candidato.imageMessage) {
      midia = candidato.imageMessage;
      tipo = 'image';
      break;
    }
    if (candidato.videoMessage) {
      midia = candidato.videoMessage;
      tipo = 'video';
      break;
    }
  }

  const textoComando = msg?.message?.conversation || msg?.message?.extendedTextMessage?.text || '';
  if (!midia) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'fundobv',
      prefixo: prefixoDoComando(textoComando, 'fundobv'),
      titulo: 'PERSONALIZAR A MÍDIA DAS BOAS-VINDAS',
      descricao: 'Envie uma imagem, vídeo ou GIF e responda à mídia com este comando. Ela substituirá completamente o vídeo e a mensagem padrão.',
      formato: '(responder a uma imagem, vídeo ou GIF)',
      exemplos: ['envie a mídia ao grupo e responda a ela com !fundobv'],
      observacoes: ['A legenda personalizada é configurada com !legendabvtexto.', 'A mídia personalizada substitui o vídeo e a legenda padrão; os dois não são enviados juntos.', 'Limite de 8 MB para armazenamento da mídia.'],
      relacionados: [prefixoDoComando(textoComando, 'fundobv') + 'legendabvtexto <legenda>'],
    });
    return;
  }

  try {
    const stream = await downloadContentFromMessage(midia, tipo);
    const partes = [];
    let tamanho = 0;
    for await (const parte of stream) {
      const chunk = Buffer.from(parte);
      tamanho += chunk.length;
      if (tamanho > 8 * 1024 * 1024) throw new Error('A mídia ultrapassa o limite de 8 MB.');
      partes.push(chunk);
    }
    const buffer = Buffer.concat(partes);
    if (!buffer.length) throw new Error('A mídia recebida está vazia.');

    const mimetype = String(midia.mimetype || (tipo === 'image' ? 'image/jpeg' : 'video/mp4')).toLowerCase();
    const gif = tipo === 'video' && (midia.gifPlayback === true || mimetype === 'image/gif');
    if (tipo === 'image' && !mimetype.startsWith('image/')) {
      throw new Error('O arquivo enviado não é uma imagem válida.');
    }
    if (tipo === 'video' && !mimetype.startsWith('video/') && !gif) {
      throw new Error('O arquivo enviado não é um vídeo ou GIF compatível.');
    }

    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      {
        $set: {
          boasVindasMidia: buffer.toString('base64'),
          boasVindasMidiaTipo: tipo,
          boasVindasMidiaMime: mimetype,
          boasVindasMidiaGif: gif,
        },
        $unset: { boasVindasFotoFundo: 1 },
      },
      { upsert: true }
    );

    await sock.sendMessage(jid, {
      text: '✅ Mídia personalizada salva! Ela substituirá o vídeo padrão. Configure a legenda com *!legendabvtexto <texto>*.',
    }, { quoted: msg });
  } catch (err) {
    console.error('[handleFundoBoasVindas] Erro:', err.message);
    await sock.sendMessage(jid, {
      text: '❌ Não consegui salvar essa mídia: ' + err.message,
    }, { quoted: msg });
  }
}

async function processarBemVindo(sock, jid, novoMembro, nomeDisplay, participantAliases = [], options = {}) {
  try {
    const consultarAcesso = typeof options.getGroupAccessStatus === 'function'
      ? options.getGroupAccessStatus
      : getGroupAccessStatus;
    const statusAcesso = await consultarAcesso(jid);
    if (statusAcesso === 'limited') return;

    const cfg = await GrupoConfig.findOne({ idGrupo: jid })
      .select('+boasVindasFotoFundo +boasVindasMidia')
      .lean();

    const { ativo } = obterEstadoBoasVindas(cfg);
    if (!ativo) return;

    const meta = await sock.groupMetadata(jid).catch(() => null);
    const idsParticipante = [...new Set([novoMembro, ...participantAliases]
      .map(value => normalizarJidUsuario(value))
      .filter(Boolean))];
    const phoneInfo = await resolvePhoneAndJid(novoMembro, sock);
    const { numero, mentions: mencoes } = obterMencaoBoasVindas(
      novoMembro,
      idsParticipante,
      phoneInfo
    );
    const nomeResolvido = await resolveDisplayName(novoMembro, sock, {}, {
      candidateJids: idsParticipante,
      preferredName: nomeDisplay,
      fallback: 'novo membro',
    });
    const nomeGrupo = meta?.subject || 'este grupo';
    const descricao = meta?.desc || 'Descrição não definida.';

    // Compatibilidade: uma imagem antiga salva como fundo passa a substituir o vídeo padrão.
    const midiaPersonalizada = cfg?.boasVindasMidia
      ? {
          buffer: Buffer.from(cfg.boasVindasMidia, 'base64'),
          tipo: cfg.boasVindasMidiaTipo || 'image',
          mimetype: cfg.boasVindasMidiaMime || 'image/jpeg',
          gif: cfg.boasVindasMidiaGif === true,
        }
      : cfg?.boasVindasFotoFundo
        ? { buffer: Buffer.from(cfg.boasVindasFotoFundo, 'base64'), tipo: 'image', mimetype: 'image/jpeg' }
        : null;

    let mensagemBase;
    if (midiaPersonalizada) {
      // Mídia personalizada não herda a legenda padrão. Só usa legenda definida pelo administrador.
      mensagemBase = cfg?.boasVindasTextoMensagem || cfg?.boasVindasFotoMensagem || cfg?.bemVindoMensagem || '';
    } else {
      mensagemBase = obterMensagemBoasVindas(cfg, 'texto');
    }

    const mensagem = mensagemBase
      ? substituirMarcadoresBoasVindas(mensagemBase, numero, nomeGrupo, descricao, nomeResolvido)
      : '';

    await enviarBoasVindasComVideo(sock, jid, mensagem, {
      mentions: mencoes,
      midiaPersonalizada,
    });
  } catch (e) {
    console.error('[processarBemVindo] Erro ao enviar:', e.message);
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !fechar / !abrir ──────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

const ORNAMENTO_AUTOFECHAR = '┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉';

function formatarCartaoAutoFechar(titulo, linhas) {
  return formatarCartaoTicoOrnamentado(titulo, linhas, {
    ornamento: ORNAMENTO_AUTOFECHAR,
  });
}

function invalidarCacheGrupo(jid) {
  try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
}

function validarHorarioAutoFechar(valor) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(String(valor || '').trim());
}

async function enviarCartaoAutoFechar(sock, msg, jid, titulo, linhas) {
  await sock.sendMessage(jid, {
    text: formatarCartaoAutoFechar(titulo, linhas),
  }, { quoted: msg });
}

async function handleFecharAbrir(sock, msg, jid, fechar, args = '') {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, fechar ? 'fechar' : 'abrir')) return;

  const horario = String(args || '').trim();
  if (horario) {
    if (!validarHorarioAutoFechar(horario)) {
      await enviarCartaoAutoFechar(sock, msg, jid, '⏰ HORÁRIO INVÁLIDO', [
        'Informe um horário válido no formato *HH:MM* (24 horas).',
        '',
        fechar ? 'Exemplo: */fechar 22:00*' : 'Exemplo: */abrir 08:00*',
      ]);
      return;
    }

    const campoHorario = fechar ? 'horaFechar' : 'horaAbrir';
    try {
      const cfgAtual = await GrupoConfig.findOne({ idGrupo: jid }).lean();
      const horarioOposto = fechar ? cfgAtual?.horaAbrir : cfgAtual?.horaFechar;
      if (horarioOposto === horario) {
        await enviarCartaoAutoFechar(sock, msg, jid, '⏰ HORÁRIOS IGUAIS', [
          'A abertura e o fecho não podem ocorrer no mesmo minuto.',
          '',
          'Escolha horários diferentes para evitar conflitos.',
        ]);
        return;
      }

      await GrupoConfig.findOneAndUpdate(
        { idGrupo: jid },
        { $set: { idGrupo: jid, [campoHorario]: horario } },
        { upsert: true, returnDocument: 'after' },
      );
      invalidarCacheGrupo(jid);

      const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
      const autoAtivo = cfg?.autoFecharAtivo === true;
      await enviarCartaoAutoFechar(
        sock,
        msg,
        jid,
        fechar ? '🌙 HORÁRIO DE FECHO' : '☀️ HORÁRIO DE ABERTURA',
        [
          fechar ? '✅ Horário de fecho definido!' : '✅ Horário de abertura definido!',
          '',
          `🕒 *Horário:* ${horario}`,
          '🔄 *Frequência:* Todos os dias',
          `🤖 *Sistema automático:* ${autoAtivo ? 'ACTIVADO' : 'DESACTIVADO'}`,
          '',
          fechar
            ? 'O Tico usará este horário para fechar o grupo automaticamente.'
            : 'O Tico usará este horário para abrir o grupo automaticamente.',
          autoAtivo ? '' : 'Active com */autofechar on* depois de configurar os dois horários.',
        ].filter(Boolean),
      );
    } catch (error) {
      console.error('[AutoFechar] Erro ao guardar horário:', error?.message || error);
      await enviarCartaoAutoFechar(sock, msg, jid, '❌ FALHA AO GUARDAR', [
        'Não foi possível guardar este horário.',
        'Tente novamente em instantes.',
      ]);
    }
    return;
  }

  try {
    await sock.groupSettingUpdate(jid, fechar ? 'announcement' : 'not_announcement');

    const linhas = [
      fechar
        ? 'Apenas administradores podem enviar mensagens.'
        : 'Todos os participantes podem enviar mensagens.',
      '',
      'Esta alteração foi executada imediatamente.',
    ];

    // Só anuncia a próxima mudança quando a automação diária está activa.
    try {
      const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
      if (cfg?.autoFecharAtivo === true) {
        const local = obterDataHoraLocal();
        const proximaMudanca = obterProximaMudancaAutomatica({
          acaoAtual: fechar ? 'fechar' : 'abrir',
          diaAtual: local.dia,
          horaAtual: local.hora,
          horaFechar: cfg.horaFechar,
          horaAbrir: cfg.horaAbrir,
        });
        const linhasProxima = criarLinhasProximaMudanca(proximaMudanca);
        if (linhasProxima.length) linhas.splice(2, 0, ...linhasProxima, '');
      }
    } catch (errorConfig) {
      console.warn('[handleFecharAbrir] Não foi possível consultar a próxima mudança automática:', errorConfig?.message || errorConfig);
    }

    await enviarCartaoAutoFechar(
      sock,
      msg,
      jid,
      fechar ? '🔒 GRUPO FECHADO' : '🔓 GRUPO ABERTO',
      linhas,
    );
  } catch (err) {
    console.error('[handleFecharAbrir] Erro:', err.message);
    await enviarCartaoAutoFechar(sock, msg, jid, '❌ NÃO FOI POSSÍVEL ALTERAR', [
      'Não consegui alterar as configurações do grupo.',
      'Verifique se o Tico Bot é administrador e tem permissão para fechar ou abrir o grupo.',
    ]);
  }
}

async function handleAutoFecharToggle(sock, msg, jid, args = '') {
  if (!somenteGrupo(jid)) {
    await enviarCartaoAutoFechar(sock, msg, jid, '⚠️ COMANDO INDISPONÍVEL', [
      'Este comando só pode ser utilizado em grupos.',
    ]);
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'autofechar')) return;

  const acao = String(args || '').trim().toLowerCase();
  if (!['on', 'off'].includes(acao)) {
    try {
      const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
      await enviarCartaoAutoFechar(sock, msg, jid, '🤖 CONTROLO AUTOFECHAR', [
        `*Estado:* ${cfg?.autoFecharAtivo ? 'ACTIVADO' : 'DESACTIVADO'}`,
        '',
        'Use */autofechar on* para activar.',
        'Use */autofechar off* para desactivar.',
      ]);
    } catch (error) {
      console.error('[AutoFechar] Erro ao consultar o estado:', error?.message || error);
      await enviarCartaoAutoFechar(sock, msg, jid, '❌ FALHA NA CONSULTA', [
        'Não foi possível consultar o estado do sistema automático.',
      ]);
    }
    return;
  }

  try {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
    const jaAtivo = cfg?.autoFecharAtivo === true;

    if (acao === 'on' && jaAtivo) {
      await enviarCartaoAutoFechar(sock, msg, jid, '🤖 AUTOFECHAR JÁ ACTIVADO', [
        'O sistema automático já está activo neste grupo.',
      ]);
      return;
    }
    if (acao === 'off' && !jaAtivo) {
      await enviarCartaoAutoFechar(sock, msg, jid, '🤖 AUTOFECHAR JÁ DESACTIVADO', [
        'O sistema automático já está desactivado neste grupo.',
        'Os horários guardados foram mantidos.',
      ]);
      return;
    }
    if (acao === 'on' && (!validarHorarioAutoFechar(cfg?.horaFechar) || !validarHorarioAutoFechar(cfg?.horaAbrir))) {
      await enviarCartaoAutoFechar(sock, msg, jid, '⏰ CONFIGURE OS HORÁRIOS', [
        'Antes de activar, defina os dois horários:',
        '',
        '🌙 */fechar 22:00* — horário de fecho.',
        '☀️ */abrir 08:00* — horário de abertura.',
        '',
        'Depois, use */autofechar on*.',
      ]);
      return;
    }

    const ativo = acao === 'on';
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { idGrupo: jid, autoFecharAtivo: ativo } },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);

    if (ativo) {
      await enviarCartaoAutoFechar(sock, msg, jid, '🤖 AUTOFECHAR ACTIVADO', [
        '✅ Sistema automático ACTIVADO!',
        '',
        `🌙 *Fechamento:* ${cfg.horaFechar}`,
        `☀️ *Abertura:* ${cfg.horaAbrir}`,
        '🔄 *Frequência:* Diariamente',
        '',
        'O Tico controlará automaticamente os horários deste grupo.',
      ]);
    } else {
      await enviarCartaoAutoFechar(sock, msg, jid, '🤖 AUTOFECHAR DESACTIVADO', [
        '⏸️ Sistema automático desactivado!',
        '',
        'Os horários foram mantidos, mas nenhuma abertura ou fecho automático será executado.',
        '',
        'Use */autofechar on* para reactivar.',
      ]);
    }
  } catch (error) {
    console.error('[AutoFechar] Erro ao alterar o estado:', error?.message || error);
    await enviarCartaoAutoFechar(sock, msg, jid, '❌ FALHA AO ACTUALIZAR', [
      'Não foi possível guardar o estado do sistema automático.',
      'Tente novamente em instantes.',
    ]);
  }
}

async function handleHorariosAutoFechar(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoAutoFechar(sock, msg, jid, '⚠️ COMANDO INDISPONÍVEL', [
      'Este comando só pode ser utilizado em grupos.',
    ]);
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'horarios')) return;

  try {
    const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
    await enviarCartaoAutoFechar(sock, msg, jid, '📅 HORÁRIOS DO GRUPO', [
      `🌙 *Fechamento:* ${cfg?.horaFechar || 'Não configurado'}`,
      `☀️ *Abertura:* ${cfg?.horaAbrir || 'Não configurado'}`,
      '',
      '🔄 *Repetição:* Diariamente',
      `🤖 *Sistema:* ${cfg?.autoFecharAtivo ? 'ACTIVADO' : 'DESACTIVADO'}`,
      '',
      cfg?.autoFecharAtivo
        ? 'O Tico está a gerir os horários deste grupo automaticamente.'
        : 'Configure os horários e use */autofechar on* para activar.',
    ]);
  } catch (error) {
    console.error('[AutoFechar] Erro ao consultar horários:', error?.message || error);
    await enviarCartaoAutoFechar(sock, msg, jid, '❌ FALHA NA CONSULTA', [
      'Não foi possível consultar os horários deste grupo.',
    ]);
  }
}

async function handleLimparHorariosAutoFechar(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoAutoFechar(sock, msg, jid, '⚠️ COMANDO INDISPONÍVEL', [
      'Este comando só pode ser utilizado em grupos.',
    ]);
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'limparhorarios')) return;

  try {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      {
        $set: { idGrupo: jid, autoFecharAtivo: false },
        $unset: {
          horaFechar: 1,
          horaAbrir: 1,
          autoFecharUltimoFechoDia: 1,
          autoFecharUltimaAberturaDia: 1,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);
    await enviarCartaoAutoFechar(sock, msg, jid, '🧹 HORÁRIOS REMOVIDOS', [
      '✅ Programação removida!',
      '',
      'Os horários automáticos de abertura e fecho foram apagados.',
      'O sistema automático também foi desactivado.',
      '',
      'Poderá configurar novos horários a qualquer momento.',
    ]);
  } catch (error) {
    console.error('[AutoFechar] Erro ao limpar horários:', error?.message || error);
    await enviarCartaoAutoFechar(sock, msg, jid, '❌ FALHA AO LIMPAR', [
      'Não foi possível remover os horários deste grupo.',
      'Tente novamente em instantes.',
    ]);
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !bot on/off ───────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

function formatarCartaoControleBot(titulo, linhas = []) {
  return compactarCabecalhoCartaoTico(formatarCartaoTico(titulo, linhas));
}

async function handleBotToggle(sock, msg, jid, args, isAdminUser) {
  const formatarCartaoTico = formatarCartaoControleBot;

  if (!somenteGrupo(jid)) {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('⚠️ COMANDO INDISPONÍVEL', [
        'Este comando só pode ser usado em grupos.',
      ]),
    }, { quoted: msg });
  }

  if (!isAdminUser) {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('🔒 ACESSO RESTRITO', [
        'Apenas administradores podem alterar o estado do bot.',
      ]),
    }, { quoted: msg });
  }

  const acao = (args || '').trim().toLowerCase();
  if (!['on', 'off'].includes(acao)) {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('🤖 CONTROLE DO BOT', [
        'Use um dos comandos abaixo para controlar o Tico neste grupo:',
        '!bot on — ativar o bot',
        '!bot off — desativar o bot',
        '',
        'Apenas administradores podem usar este comando.',
      ]),
    }, { quoted: msg });
  }

  const ativo    = acao === 'on';
  const cfgAtual = await GrupoConfig.findOne({ idGrupo: jid }).lean();

  const jaAtivo = cfgAtual ? cfgAtual.botAtivo !== false : true;

  if (ativo && jaAtivo) {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('🤖 BOT JÁ ESTÁ LIGADO', [
        'O bot já está ativo neste grupo.',
        '',
        'Use !bot off para desativá-lo.',
      ]),
    }, { quoted: msg });
  }

  if (!ativo && !jaAtivo) {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('🔕 BOT JÁ ESTÁ DESLIGADO', [
        'O bot já está desativado neste grupo.',
        '',
        'Use !bot on para reativá-lo.',
      ]),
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
      text: formatarCartaoTico('❌ FALHA AO ATUALIZAR', [
        'Não foi possível salvar a configuração do bot.',
        'Tente novamente em instantes.',
      ]),
    }, { quoted: msg });
  }

  if (ativo) {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('🤖 BOT LIGADO', [
        'Bot ligado neste grupo.',
        'Os comandos estão disponíveis novamente.',
      ]),
    }, { quoted: msg });
  } else {
    return sock.sendMessage(jid, {
      text: formatarCartaoTico('🔕 BOT DESLIGADO', [
        'Bot desligado neste grupo.',
        'Não responderei aos comandos enquanto estiver desativado.',
        '',
        'Use !bot on para reativá-lo.',
      ]),
    }, { quoted: msg });
  }
}

module.exports = {
  handleAntiLink,
  handleContentFilter,
  CONTENT_FILTER_COMMANDS,
  handleAntiLinkGp,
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
  handleRestaurarBoasVindasPadrao,
  criarAtualizacaoBoasVindasPadrao,
  extrairArgumentosBoasVindas,
  substituirMarcadoresBoasVindas,
  obterMencaoBoasVindas,
  MENSAGEM_BOAS_VINDAS_PADRAO,
  obterEstadoBoasVindas,
  obterMensagemBoasVindas,
  obterVideoBoasVindasBuffer,
  enviarBoasVindasComVideo,
  processarBemVindo,
  handleBotToggle,
  handleFecharAbrir,
  handleAutoFecharToggle,
  handleHorariosAutoFechar,
  handleLimparHorariosAutoFechar,
};
