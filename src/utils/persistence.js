'use strict';

const path = require('path');
const fs   = require('fs');
const { getGroupPrefix } = require('./prefixos');
const { incrementGroupCounter, incrementarAtividadeGrupo } = require('./group-activity');
const { criarDeduplicadorMensagens } = require('./message-dedupe');
const { resolveInstanceScopedPath } = require('../config/tico-runtime-instance');

// handlers/relacionamento expõe os Maps de estado (xpCasais, bloqueados,
// diariosUsados, xpBonus) que este módulo restaura/persiste no data.json.
// Isso preserva 1:1 o comportamento do bot.js original — nenhuma lógica
// nova, só extração.
const relacionamentoHandler = require('../handlers/relacionamento');

// ═══════════════════════════════════════════════════════════════
// ─── Arquivo de persistência local (cache — MongoDB é a fonte
// de verdade dos dados de jogo/economia; este arquivo guarda só
// contadores locais de atividade e estado efêmero de sessão) ────
// ═══════════════════════════════════════════════════════════════

const DATA_DIRECTORY = path.resolve(__dirname, '..', '..');
const DATA_FILE = resolveInstanceScopedPath(DATA_DIRECTORY, 'data.json', process.env);
const DATA_BACKUP_FILE = `${DATA_FILE}.bak`;

function dadosPadrao() {
  return {
    msgCount: {},
    stickerCount: {},
    cmdCount: {},
    groupActivityCount: {},
    pinnedMessages: {},
    groupConfig: {},
    warnings: {},
    relacionamentos: {},
    relacionamentoXp: {},
    relacionamentoBloqueados: {},
    relacionamentoDiarios: {},
    relacionamentoXpBonus: {},
    messageReceipts: {},
  };
}

function lerArquivoJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('O conteúdo JSON precisa ser um objecto.');
  }
  return parsed;
}

function pontuarDadosPersistidos(data) {
  const campos = [
    'msgCount', 'stickerCount', 'cmdCount',
    'groupMsgCount', 'groupStickerCount', 'groupCmdCount', 'groupActivityCount',
    'messageReceipts', 'warnings', 'relacionamentos',
    'relacionamentoXp', 'relacionamentoBloqueados',
    'relacionamentoDiarios', 'relacionamentoXpBonus',
  ];
  return campos.reduce((total, campo) => {
    const valor = data?.[campo];
    return total + (valor && typeof valor === 'object' && !Array.isArray(valor)
      ? Object.keys(valor).length
      : 0);
  }, 0);
}

function selecionarDadosPersistidos() {
  let melhor = null;
  for (const filePath of [DATA_FILE, DATA_BACKUP_FILE]) {
    try {
      const data = lerArquivoJson(filePath);
      if (!data) continue;
      const pontuacao = pontuarDadosPersistidos(data);
      if (!melhor || pontuacao > melhor.pontuacao) {
        melhor = { data, filePath, pontuacao };
      }
    } catch (e) {
      if (fs.existsSync(filePath)) {
        console.error(`⚠️ Erro ao validar ${path.basename(filePath)}:`, e.message);
      }
    }
  }
  return melhor;
}

// Trabalhadores do node --test não devem ler nem sobrescrever o histórico do bot.
const emTesteNode = Boolean(process.env.NODE_TEST_CONTEXT);

function loadData() {
  if (emTesteNode) return dadosPadrao();
  const melhor = selecionarDadosPersistidos();
  if (!melhor) return dadosPadrao();
  if (melhor.filePath !== DATA_FILE) {
    console.warn(`⚠️ ${path.basename(DATA_FILE)} inválido ou incompleto; carregados os dados mais completos de ${path.basename(DATA_BACKUP_FILE)}.`);
  }
  return melhor.data;
}

const _savedData   = loadData();
const msgCount     = new Map(Object.entries(_savedData.msgCount     || {}));
const stickerCount = new Map(Object.entries(_savedData.stickerCount || {}));
const cmdCount     = new Map(Object.entries(_savedData.cmdCount     || {}));
const groupMsgCount     = new Map(Object.entries(_savedData.groupMsgCount     || {}));
const groupStickerCount = new Map(Object.entries(_savedData.groupStickerCount || {}));
const groupCmdCount     = new Map(Object.entries(_savedData.groupCmdCount     || {}));
const groupActivityCount = new Map(Object.entries(_savedData.groupActivityCount || {}));
const messageDeduper = criarDeduplicadorMensagens({ registros: _savedData.messageReceipts || {} });

// Warnings: Map<groupJid, Map<userJid, count>>
const warnings = new Map();
for (const [gJid, usersObj] of Object.entries(_savedData.warnings || {})) {
  if (typeof usersObj === 'object') warnings.set(gJid, new Map(Object.entries(usersObj)));
}

// ── Restaura relacionamentos e estados associados ──
const relacionamentos = new Map(Object.entries(_savedData.relacionamentos || {}));

for (const [k, v] of Object.entries(_savedData.relacionamentoXp || {})) {
  relacionamentoHandler.xpCasais.set(k, v);
}
for (const [k, v] of Object.entries(_savedData.relacionamentoBloqueados || {})) {
  relacionamentoHandler.bloqueados.set(k, v);
}
for (const [k, v] of Object.entries(_savedData.relacionamentoDiarios || {})) {
  relacionamentoHandler.diariosUsados.set(k, v);
}
for (const [k, v] of Object.entries(_savedData.relacionamentoXpBonus || {})) {
  relacionamentoHandler.xpBonus.set(k, v);
}

console.log(`📂 Dados carregados: ${msgCount.size} usuário(s) no histórico, ${relacionamentos.size} relacionamento(s)`);

function saveData() {
  if (emTesteNode || process.env.TICO_TEST_MODE === '1') return;

  const tempFile = `${DATA_FILE}.${process.pid}.tmp`;
  const backupTempFile = `${DATA_BACKUP_FILE}.${process.pid}.tmp`;
  try {
    const fonteDados = selecionarDadosPersistidos();
    const existingData = fonteDados?.data || {};
    const origemDadosValida = fonteDados?.filePath || null;

    const warningsObj = {};
    for (const [gJid, usersMap] of warnings.entries()) {
      warningsObj[gJid] = Object.fromEntries([...usersMap.entries()]);
    }

    const data = {
      ...existingData,
      msgCount:       Object.fromEntries([...msgCount.entries()]),
      stickerCount:   Object.fromEntries([...stickerCount.entries()]),
      cmdCount:       Object.fromEntries([...cmdCount.entries()]),
      groupMsgCount:     Object.fromEntries([...groupMsgCount.entries()]),
      groupStickerCount: Object.fromEntries([...groupStickerCount.entries()]),
      groupCmdCount:     Object.fromEntries([...groupCmdCount.entries()]),
      groupActivityCount: Object.fromEntries([...groupActivityCount.entries()]),
      messageReceipts:    messageDeduper.exportar(),
      warnings:       warningsObj,
      groupConfig: {
        autoSticker: [...autoStickerGroups],
        prefixos:    Object.fromEntries([...prefixMap.entries()]),
      },
      relacionamentos:          Object.fromEntries([...relacionamentos.entries()]),
      relacionamentoXp:         Object.fromEntries([...relacionamentoHandler.xpCasais.entries()]),
      relacionamentoBloqueados: Object.fromEntries([...relacionamentoHandler.bloqueados.entries()]),
      relacionamentoDiarios:    Object.fromEntries([...relacionamentoHandler.diariosUsados.entries()]),
      relacionamentoXpBonus:    Object.fromEntries([...relacionamentoHandler.xpBonus.entries()]),
    };

    const serialized = JSON.stringify(data, null, 2);
    JSON.parse(serialized);
    fs.writeFileSync(tempFile, serialized, { encoding: 'utf8', flag: 'w' });
    JSON.parse(fs.readFileSync(tempFile, 'utf8'));

    // Preserve the last valid snapshot before replacing the primary file.
    if (origemDadosValida === DATA_FILE) {
      fs.copyFileSync(DATA_FILE, backupTempFile);
      JSON.parse(fs.readFileSync(backupTempFile, 'utf8'));
      fs.renameSync(backupTempFile, DATA_BACKUP_FILE);
    } else if (!fs.existsSync(DATA_BACKUP_FILE)) {
      fs.copyFileSync(tempFile, backupTempFile);
      fs.renameSync(backupTempFile, DATA_BACKUP_FILE);
    }

    // A same-volume rename replaces the destination atomically on Windows.
    fs.renameSync(tempFile, DATA_FILE);
  } catch (e) {
    console.error('⚠️ Erro ao salvar data.json com segurança:', e.message);
  } finally {
    for (const filePath of [tempFile, backupTempFile]) {
      try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    }
  }
}

const persistenceTimer = setInterval(saveData, 60 * 1000);

function stopPersistence() {
  clearInterval(persistenceTimer);
}

// ── Configuração de grupo salva (auto-sticker, prefixos) ──────────────────
const _cfg = _savedData.groupConfig || {};
const autoStickerGroups = new Set(_cfg.autoSticker || []);
const prefixMap         = new Map();
if (_cfg.prefixos) {
  for (const [k, v] of Object.entries(_cfg.prefixos)) prefixMap.set(k, v);
}

function getPrefix(jid) {
  // Fonte única: cache de utils/prefixos (atualizado por setGroupPrefix e hidratado do Mongo).
  // Se ele ainda estiver no padrão, cai no valor legado do data.json.
  const p = getGroupPrefix(jid);
  return p !== '!' ? p : (prefixMap.get(jid) || '!');
}

const pinnedMessages = new Map(Object.entries(_savedData.pinnedMessages || {}));

// ─── Contadores (chamam saveData() com throttling — igual ao original) ──────
function contarSticker(jid, groupJid = null, map = stickerCount) {
  if (!jid || !map || typeof map.set !== 'function') return;
  map.set(jid, (map.get(jid) || 0) + 1);
  if (map === stickerCount && groupJid) incrementGroupCounter(groupStickerCount, groupJid, jid);
  if (map === stickerCount) saveData();
}
function registrarAtividadeGrupo(jid, groupJid, category) {
  if (!jid || !groupJid) return 0;
  return incrementarAtividadeGrupo(groupActivityCount, groupJid, jid, category);
}

function contarCmd(jid, groupJid = null, activityJid = jid) {
  cmdCount.set(jid, (cmdCount.get(jid) || 0) + 1);
  if (groupJid) {
    incrementGroupCounter(groupCmdCount, groupJid, jid);
    registrarAtividadeGrupo(activityJid || jid, groupJid, 'commands');
  }
  if (cmdCount.get(jid) % 5 === 0) saveData();
}
function registrarEventoMensagemUnico(chaveEvento) {
  return messageDeduper.registrar(chaveEvento);
}

function contarMensagem(jid, nome, groupJid = null) {
  if (!jid) return;
  const cur = msgCount.get(jid) || { nome, count: 0 };
  cur.nome  = nome || cur.nome;
  cur.count++;
  msgCount.set(jid, cur);
  if (groupJid) incrementGroupCounter(groupMsgCount, groupJid, jid);
  if (cur.count % 10 === 0) saveData();
}

module.exports = {
  DATA_FILE,
  loadData,
  saveData,
  stopPersistence,

  msgCount,
  stickerCount,
  cmdCount,
  groupMsgCount,
  groupStickerCount,
  groupCmdCount,
  groupActivityCount,
  warnings,
  relacionamentos,
  pinnedMessages,

  autoStickerGroups,
  prefixMap,
  getPrefix,

  contarSticker,
  contarCmd,
  contarMensagem,
  registrarAtividadeGrupo,
  registrarEventoMensagemUnico,
};
