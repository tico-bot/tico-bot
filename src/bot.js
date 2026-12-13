/**
 * WhatsApp Sticker Bot – Tico
 * bot.js principal – Integrado com o router modular (router.js)
 */
require('dotenv').config();

// Fuso horário padrão de todo o processo: Brasília (America/Sao_Paulo).
// Datas persistidas como Date continuam sendo instantes UTC no MongoDB.
const { TZ } = require('./utils/tempo');
process.env.TZ = TZ;

const dns = require('dns');
dns.setServers(['8.8.8.8', '1.1.1.1']);

// ─── Core Node.js ─────────────────────────────────────────────────────────────
const path = require('path');
const fs   = require('fs');

// ─── Dependências externas ────────────────────────────────────────────────────
const {
  default: makeWASocket,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
} = require('@whiskeysockets/baileys');

const { resolveWhatsAppVersion } = require('./utils/whatsappVersion');
const { useMongoAuthState, clearMongoAuthState, removeSessionsForUser } = require('./mongoAuthState');
const { Boom }  = require('@hapi/boom');
const pino      = require('pino');
const QRCode    = require('qrcode');
const mongoose  = require('mongoose');
const PetSpawn  = require('./models/PetSpawn');
const GrupoConfig = require('./models/GrupoConfig');
const CarteiraGrupo = require('./models/CarteiraGrupo');

// ─── Scripts & Utils ──────────────────────────────────────────────────────────
const { rodarAtualizacao } = require('./scripts/atualizarGrupos.js');
const { envolverSocketTico } = require('./handlers/diversao/tico-ui');
const { acquireLock, startHeartbeat, releaseLock, getLockInfo } = require('./utils/instanceLock');
const { acquireLockWithRetry } = require('./utils/acquireLockWithRetry');
const { installTicoStickerMetadata } = require('./utils/sticker-metadata');
const { installGroupQueryCache, invalidateGroupQueryCache } = require('./utils/group-query-cache');
const { getGroupMetadataCached, invalidateGroupMetadataCached, clearGroupMetadataCache } = require('./handlers/grupo/helpers');
const { saveData, relacionamentos } = require('./utils/persistence');
const Usuario = require('./models/Usuario');
const Relacionamento = require('./models/Relacionamento');
const { hidratarRelacionamentos } = require('./utils/relacionamentos');
const relacionamentoHandler = require('./handlers/relacionamento');

// ─── Router & Handlers ────────────────────────────────────────────────────────
// Fix #3: Conectado ao router.js modular!
const { handleMessage, setBotJid, contactNames } = require('./router');
const republicaScheduler = require('./handlers/republica');
const { processarBemVindo }       = require('./handlers/grupo');
const { shouldProcessMessageUpsert } = require('./handlers/utilidade/play-interactive');
const { createMessageUpsertDeduper } = require('./utils/message-upsert-deduper');
const atividadeSemanalHandler = require('./handlers/grupo/atividade-semanal');
const { iniciarAgendadorAutoFechar } = require('./handlers/grupo/autofechar');

const { initPetScheduler, registerActiveGroup, initFilhosScheduler } = require('./handlers/diversao');
const { initQuizRankingScheduler }                                   = require('./handlers/quizRanking');
const downloadsHandler                                               = require('./handlers/utilidade/downloads');
const { iniciarAgendadorAvisosEmprego, pararAgendadorAvisosEmprego } = require('./handlers/diversao/empregoAvisos');

// ─── Silenciar logs ruidosos ──────────────────────────────────────────────────
const _log = console.log.bind(console);
const _err = console.error.bind(console);
const _warn = console.warn.bind(console);
const BotLog = require('./models/BotLog');

function persistirLogBot(tipo, args) {
  try {
    if (mongoose.connection.readyState !== 1) return;
    let mensagem = args.map(x => {
      if (x instanceof Error) return x.stack || x.message;
      if (typeof x === 'string') return x;
      try { return JSON.stringify(x); } catch { return String(x); }
    }).join(' ').slice(0, 2000);
    // Não persistir credenciais ou identificadores pessoais completos nos logs.
    mensagem = mensagem
      .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
      .replace(/([?&](?:token|key|secret|password)=)[^&\s]+/gi, '$1[REDACTED]')
      .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
      .replace(/\\+?\\d{10,15}/g, '[TELEFONE]');
    const prefixo = mensagem.startsWith('[') ? mensagem.split(']')[0].slice(1, 33) : '';
    const ehComando = ['comando', 'command', 'executou', 'executando'].some(p => mensagem.toLowerCase().includes(p)) || ['!', '/', '.'].includes(mensagem.trim()[0]);
    const categoria = tipo === 'erro' ? 'erro' : tipo === 'warn' ? 'warn' : ehComando ? 'cmd' : 'info';
    BotLog.create({
      tipo: categoria,
      mensagem,
      comando: ehComando ? mensagem.slice(0, 180) : null,
      origem: prefixo || 'bot',
      timestamp: new Date(),
    }).catch(err => _err('[BotLog] Falha ao persistir registro:', err.message));
  } catch (err) {
    _err('[BotLog] Falha ao preparar registro:', err.message);
  }
}

const NOISE = [
  'Closing open session', 'Closing session:', 'SessionEntry', '_chains',
  'registrationId', 'currentRatchet', 'indexInfo', 'ephemeralKeyPair',
  'lastRemoteEphemeralKey', 'previousCounter', 'rootKey', 'baseKey',
  'remoteIdentityKey', 'Bad MAC', 'MessageCounterError', 'Failed to decrypt',
  'chainKey', 'chainType', 'messageKeys', 'pubKey', 'privKey',
  'Over 2000 messages into the future', 'Session error',
];
const isNoise = (...args) => {
  try {
    // Logs operacionais da aplicação (ex.: [PixDoar], [API], [XP]) nunca
    // devem ser descartados só porque a stack contém termos do ruído do Baileys.
    if (args.some(x => typeof x === 'string' && /^\[[^\]]+\]/.test(x))) return false;
    for (const x of args) {
      if (x && typeof x === 'object') {
        const keys = Object.keys(x);
        if (keys.some(k => NOISE.includes(k))) return true;
        const name = x?.constructor?.name || '';
        if (name === 'SessionEntry' || NOISE.some(p => name.includes(p))) return true;
      }
    }
    const s = args
      .map(x => { try { return typeof x === 'object' ? JSON.stringify(x) : String(x); } catch { return ''; } })
      .join(' ');
    return NOISE.some(p => s.includes(p));
  } catch { return false; }
};
console.log   = (...a) => { if (!isNoise(...a)) { _log(...a); persistirLogBot('info', a); } };
console.info  = (...a) => { if (!isNoise(...a)) { _log(...a); persistirLogBot('info', a); } };
console.warn  = (...a) => { if (!isNoise(...a)) { _warn(...a); persistirLogBot('warn', a); } };
console.error = (...a) => { if (!isNoise(...a)) { _err(...a); persistirLogBot('erro', a); } };

// ─── Diretórios ───────────────────────────────────────────────────────────────
const SESSION_DIR = path.resolve(__dirname, '../session');
if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });

let _botSock = null;
let _instanceLockLost = false;
let _fatalShutdown = false;
const isDuplicateMessageUpsert = createMessageUpsertDeduper();
let billingSchedulerTimer = null;
let _activeWaVersion = null;
const _rejectedWaVersions = new Set();

const { normalizarJid, normalizarJidUsuario, normalizarJidComDominio, getParticipantJids, resolveIdentityAliases } = require('./utils/identity');

function obterJidsParticipante(participante) {
  return getParticipantJids(participante);
}

function atualizarCacheContato(contato) {
  const nome = contato?.name || contato?.notify || contato?.verifiedName;
  if (typeof nome !== 'string' || !nome.trim()) return;
  const ids = getParticipantJids(contato);
  for (const id of ids) contactNames[id] = nome.trim();
}

// ─── Guards de crash ──────────────────────────────────────────────────────────
process.on('unhandledRejection', (reason) => {
  // Stack completo para identificar a origem das falhas assíncronas do Baileys.
  console.error('[Process] unhandledRejection capturado:', reason?.stack || reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Process] uncaughtException capturado:', err?.stack || err?.message || err);
});

process.on('SIGINT',  async () => { saveData(); await releaseLock(); process.exit(); });
process.on('SIGTERM', async () => { saveData(); await releaseLock(); process.exit(); });

// ─── Logger global ───────────────────────────────────────────────────────────
// Silencioso, exceto por um "ouvido" para falhas de decrypt Signal. Quando a
// sessão salva de um contato fica defasada ("Over 2000 messages into the
// future" / Bad MAC em loop), apagamos só a sessão DELE no Mongo: o Baileys
// pede retry e o remetente renegocia uma sessão nova sozinho.
const _healCooldown = new Map(); // user -> timestamp da última limpeza
const HEAL_COOLDOWN_MS = 60 * 1000;

function healSessionFromLog(line) {
  if (!line.includes('Over 2000 messages into the future')) return;

  let obj;
  try { obj = JSON.parse(line); } catch { return; }

  // Baileys pode aninhar a chave dentro de `data`, `context` ou `err`; não
  // presuma que ela estará sempre na raiz do objeto Pino.
  const jids = new Set();
  const vistos = new Set();
  const visitar = (valor, profundidade = 0) => {
    if (!valor || typeof valor !== 'object' || profundidade > 7 || vistos.has(valor)) return;
    vistos.add(valor);

    const possiveis = [
      valor.remoteJid, valor.participant, valor.remoteJidAlt, valor.participantAlt,
    ];
    for (const jid of possiveis) {
      if (typeof jid === 'string' && jid.includes('@') &&
          !jid.endsWith('@g.us') && !jid.endsWith('@broadcast')) jids.add(jid);
    }
    for (const filho of Object.values(valor)) visitar(filho, profundidade + 1);
  };
  visitar(obj);

  for (const jid of jids) {
    const user = jid.split('@')[0].split(':')[0];
    if (!user) continue;
    const last = _healCooldown.get(user) || 0;
    if (Date.now() - last < HEAL_COOLDOWN_MS) continue;
    _healCooldown.set(user, Date.now());
    removeSessionsForUser(user)
      .then(n => _log(`🩹 Sessão Signal defasada de ${user} removida (${n} registro(s)). Aguardando renegociação.`))
      .catch(err => _err('⚠️ Falha ao corrigir sessão Signal:', err?.message || err));
  }
}

function reportBaileysReceiveError(line) {
  let entry;
  try { entry = JSON.parse(String(line)); } catch { return; }

  const message = String(entry?.msg || '');
  const error = entry?.err || entry?.error || {};
  const detail = String(error?.message || error?.type || '');
  const combined = (message + (detail ? ': ' + detail : '')).trim();

  if (!/error in handling message|decrypt|bad mac|no session|session record|signal/i.test(combined)) {
    return;
  }

  // Exibe apenas a descrição do erro; nunca serializa payloads, chaves ou nós do WhatsApp.
  const safe = combined
    .replace(/\b\d{5,}(?::\d+)?@(s\.whatsapp\.net|lid|g\.us|broadcast)\b/gi, '[JID]')
    .replace(/\s+/g, ' ')
    .slice(0, 320);

  _err('[Baileys/Recepção] ' + safe);
}

const logger = pino(
  { level: 'error' },
  {
    write: (line) => {
      try {
        const content = String(line);
        healSessionFromLog(content);
        reportBaileysReceiveError(content);
      } catch {}
    },
  }
);

// ─── Encerramento seguro ──────────────────────────────────────────────────────
function encerrarPorFalhaDeEstado(motivo, error = null) {
  if (_fatalShutdown) return;
  _fatalShutdown = true;

  console.error(`[AuthState/Lock] Encerramento preventivo: ${motivo}`, error?.stack || error?.message || '');
  const socket = _botSock;
  _botSock = null;

  try {
    socket?.end?.(new Error(`Tico encerrado para proteger a sessão Signal: ${motivo}`));
  } catch (closeError) {
    console.error('[AuthState/Lock] Falha ao fechar o socket:', closeError?.message || closeError);
  }

  // Dá oportunidade ao socket para fechar; nunca tenta reconectar sem um lock válido.
  setTimeout(async () => {
    await releaseLock().catch(() => {});
    process.exit(1);
  }, 300);
}

async function iniciarBotProtegido() {
  try {
    await startBot();
  } catch (error) {
    encerrarPorFalhaDeEstado('falha ao iniciar ou restaurar a autenticação', error);
  }
}

// ─── Iniciar bot ───────────────────────────────────────────────────────────────
async function startBot() {
  if (_botSock) {
    console.warn('⚠️ startBot() chamado, mas já existe um socket ativo.');
    return;
  }

  const { state, saveCreds } = await useMongoAuthState({
    onStorageError: (error, operation) => {
      encerrarPorFalhaDeEstado(`erro ao ${operation} no MongoDB`, error);
    },
  });
  const resolvedVersion = await resolveWhatsAppVersion({
    fetchBaileysVersion: fetchLatestBaileysVersion,
    excludeVersions: [..._rejectedWaVersions],
  });
  const { version, source } = resolvedVersion;
  _activeWaVersion = version;

  console.log(`\n🤖 Iniciando bot com Baileys v${version.join('.')} (fonte: ${source})\n`);

  let sock;
  sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: ['Ubuntu', 'Chrome-Bot', '1.0.0'],
    cachedGroupMetadata: async (jid) => {
      if (!sock) return undefined;
      try {
        return await getGroupMetadataCached(sock, jid);
      } catch {
        return undefined;
      }
    },
    patchMessageBeforeSending: (message) => {
      const requiresPatch = !!(
        message.buttonsMessage  ||
        message.templateMessage ||
        message.listMessage     ||
        message.stickerMessage
      );
      if (requiresPatch) {
        message = {
          viewOnceMessageV2: {
            message: {
              messageContextInfo: {
                deviceListMetadataVersion: 2,
                deviceListMetadata: {},
              },
              ...message,
            },
          },
        };
      }
      return message;
    },
  });

  // O socket inteiro usa o cartão oficial: comandos, eventos, alertas e agendadores.
  // Os metadados das figurinhas são instalados primeiro para manter a ordem dos interceptadores.
  installTicoStickerMetadata(sock);
  sock = envolverSocketTico(sock);
  installGroupQueryCache(sock);
  _botSock = sock;

  sock.ev.on('creds.update', () => {
    saveCreds().catch(error => {
      encerrarPorFalhaDeEstado('não foi possível persistir as credenciais do WhatsApp', error);
    });
  });

  // Popula contactNames (usado por !gold, !mute, !ban, etc. para mostrar nome
  // em vez do número/LID cru) — sem isso o objeto fica sempre vazio.
  sock.ev.on('contacts.upsert', cs => {
    for (const c of cs) atualizarCacheContato(c);
  });
  sock.ev.on('contacts.update', cs => {
    for (const c of cs) atualizarCacheContato(c);
  });

  // Votos de enquete
  const grupoHandler = require('./handlers/grupo');
  grupoHandler.registerPollVoteHandler(sock);

  // Invalida o cache de metadados quando os participantes de um grupo mudam.
  sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
    invalidateGroupMetadataCached(id);
    if (action === 'add') {
      for (const p of participants) {
        await atividadeSemanalHandler.registrarEntradaGrupo(id, p).catch(error => {
          console.error('[AtividadeSemanal] Falha ao registar entrada de participante:', error?.message || error);
        });
        const participantIds = obterJidsParticipante(p);
        const participantJid = participantIds.find(value => value.endsWith('@s.whatsapp.net'))
          || participantIds[0];
        if (!participantJid) continue;
        const nomeDisplay = typeof p === 'object' ? (p.notify || p.name || p.verifiedName) : undefined;
        await processarBemVindo(sock, id, participantJid, nomeDisplay, participantIds);
      }
    } else if (action === 'remove' || action === 'leave') {
      const botIds = new Set([
        normalizarJidUsuario(sock.user?.id),
        normalizarJidComDominio(sock.user?.lid, 'lid'),
      ].filter(Boolean));
      const botSaiu = participants.some(p =>
        obterJidsParticipante(p).some(participantId => botIds.has(participantId))
      );

      if (botSaiu) {
        console.log(`🚪 Bot foi removido ou saiu do grupo ${id}. Limpando dados do ranking e integrantes do grupo...`);
        const CarteiraGrupo = require('./models/CarteiraGrupo');
        const GrupoConfig   = require('./models/GrupoConfig');
        await atividadeSemanalHandler.limparGrupoAtividade(id).catch(error => {
          console.error('[AtividadeSemanal] Falha ao limpar dados do grupo:', error?.message || error);
        });
        await CarteiraGrupo.deleteMany({ idGrupo: id });
        await GrupoConfig.deleteOne({ idGrupo: id });
      } else {
        // Se um parceiro deixar o grupo de origem, encerra o relacionamento e seus bônus.
        const relacionamentosEncerrados = await relacionamentoHandler.handleGroupParticipantLeave(
          sock, id, participants, action, relacionamentos
        );
        if (relacionamentosEncerrados > 0) {
          saveData();
          console.log('[relacionamento] Encerrados automaticamente ' + relacionamentosEncerrados + ' vínculo(s) após saída de participante.');
        }

        // Um ou mais integrantes saíram/foram removidos do grupo — remove do rank do grupo
        const CarteiraGrupo = require('./models/CarteiraGrupo');
        // A camada central expande somente vínculos PN/LID confirmados e variantes
        // telefónicas brasileiras; nunca fabrica PN a partir dos dígitos de um LID.
        const targetJids = [...new Set(participants.flatMap(obterJidsParticipante))];
        await atividadeSemanalHandler.registrarSaidaGrupo(id, participants).catch(error => {
          console.error('[AtividadeSemanal] Falha ao registar saída de participante:', error?.message || error);
        });
        const setJids = await resolveIdentityAliases(targetJids, { includeBrazilianVariants: true });

        const deletados = await CarteiraGrupo.deleteMany({
          idGrupo: id,
          idWhatsApp: { $in: setJids }
        });

        if (deletados.deletedCount > 0) {
          console.log(`👤 Removidos ${deletados.deletedCount} integrante(s) que saíram do grupo ${id} do ranking.`);
        }
      }
    }
  });

  // Mensagens
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    const lote = Array.isArray(messages) ? messages : [];
    // O filtro é aplicado individualmente. Um comando recente num append não
    // autoriza o processamento de todas as mensagens históricas do mesmo lote.
    const elegiveis = lote.filter(msg => shouldProcessMessageUpsert(type, msg));
    console.log(`[Messages] upsert recebido — type=${type} count=${lote.length} elegíveis=${elegiveis.length}`);

    if (!elegiveis.length) {
      if (type === 'append' && lote.length) {
        console.log(`[Messages] append histórico ignorado — ${lote.length} mensagem(ns) sem comando recente ou resposta interactiva válida.`);
      }
      return;
    }

    for (const msg of elegiveis) {
      if (msg?.key?.fromMe) continue;
      if (!msg?.message) {
        console.warn('[Messages] Mensagem elegível recebida sem payload descodificado.');
        continue;
      }
      if (isDuplicateMessageUpsert(msg)) {
        console.log('[Messages] Mensagem duplicada ignorada pelo ID do WhatsApp.');
        continue;
      }

      console.log(`[Messages] Encaminhando ao roteador — jidType=${msg.key?.remoteJid?.split('@')[1] || 'unknown'}`);
      try {
        await handleMessage(sock, msg);
      } catch (err) {
        console.error('[MessageHandler] Erro no processamento da mensagem:', err?.stack || err?.message || err);
      }
    }
  });

  // Conexão
  let schedulersIniciados = false;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log('\n📱 Escaneie o QR Code:\n');
      try {
        console.log(await QRCode.toString(qr, { type: 'terminal', small: true }));
        await QRCode.toFile(path.resolve(__dirname, '../qrcode.png'), qr, { width: 400 });
      } catch (err) {
        console.error('[QRCode] Erro ao gerar QR:', err.message);
      }
    }

    if (connection === 'close') {
      invalidateGroupQueryCache(sock);
      clearGroupMetadataCache();
      if (_instanceLockLost || _fatalShutdown) return;
      pararAgendadorAvisosEmprego();
      republicaScheduler.pararCiclo();
      if (billingSchedulerTimer) {
        clearInterval(billingSchedulerTimer);
        billingSchedulerTimer = null;
      }
      schedulersIniciados = false;
      _botSock = null;

      const code   = new Boom(lastDisconnect?.error)?.output?.statusCode;
      const motivo = lastDisconnect?.error?.message ?? 'desconhecido';
      const logado = code !== DisconnectReason.loggedOut;

      if (code === 405 && _activeWaVersion) {
        const rejectedVersion = _activeWaVersion.join('.');
        _rejectedWaVersions.add(rejectedVersion);
        console.error(`[Baileys] O WhatsApp recusou a versão ${rejectedVersion} (405). Ela não será reutilizada nesta execução.`);
      }

      console.warn(`🔌 Desconectado. Código: ${code} | Motivo: ${motivo}`);

      if (code === DisconnectReason.connectionReplaced) {
        console.error('🚨 CONEXÃO SUBSTITUÍDA (440). Parando...');
        await releaseLock();
        process.exit(1);
      }

      if (logado) {
        const isRestartRequired = code === DisconnectReason.restartRequired;
        const delay = isRestartRequired ? 1_000 : 3_000;

        console.log(`🔄 Reconectando em ${delay / 1000}s...`);
        setTimeout(() => {
          iniciarBotProtegido();
        }, delay);
      } else {
        console.log('🚪 Sessão encerrada no WhatsApp (loggedOut - 401). Limpando credenciais...');
        try {
          await clearMongoAuthState();
        } catch (error) {
          encerrarPorFalhaDeEstado('não foi possível limpar a sessão invalidada com segurança', error);
          return;
        }
        saveData();
        await releaseLock();
        console.log('\n⚠️ Credenciais resetadas com sucesso! Execute "npm start" para gerar um novo QR Code.\n');
        process.exit(0);
      }
    }

    if (connection === 'open') {
      const botIdentidades = getParticipantJids(sock.user);
      const bJid = botIdentidades[0] || null;
      _rejectedWaVersions.clear();
      setBotJid(botIdentidades);
      console.log(`✅ Bot conectado! JID: ${bJid || 'indisponível'}\n`);

      // Actualiza o socket em cada reconexão sem criar intervalos duplicados.
      iniciarAgendadorAutoFechar(sock);

      if (!schedulersIniciados) {
        // Restaura XP dos casais e XP Dobro ativo (estavam só em memória)
        try {
          const { relacionamentos } = require('./utils/persistence');
          await require('./handlers/relacionamento').hidratarEstadoCasais(relacionamentos);
        } catch (err) {
          console.error('⚠️ Erro ao hidratar estado dos casais:', err.message);
        }

        initPetScheduler(sock);
        atividadeSemanalHandler.iniciarAgendadorAtividade(sock);
        initQuizRankingScheduler(sock, new Set());
        initFilhosScheduler();
        iniciarAgendadorAvisosEmprego(sock);
        republicaScheduler.iniciarCiclo(sock);

        const cobrancaHandler = require('./handlers/cobranca');
        const ticoVipHandler = require('./handlers/tico-vip');
        cobrancaHandler.processBillingMaintenance(sock).catch(error => {
          console.error('[cobranca] Erro na verificação inicial das mensalidades:', error.message);
        });
        ticoVipHandler.processVipBackupMaintenance(sock).catch(error => {
          console.error('[TicoVIP] Erro nos backups automáticos iniciais:', error.message);
        });
        if (billingSchedulerTimer) clearInterval(billingSchedulerTimer);
        billingSchedulerTimer = setInterval(() => {
          cobrancaHandler.processBillingMaintenance(sock).catch(error => {
            console.error('[cobranca] Erro na verificação das mensalidades:', error.message);
          });
          ticoVipHandler.processVipBackupMaintenance(sock).catch(error => {
            console.error('[TicoVIP] Erro nos backups automáticos:', error.message);
          });
        }, 15 * 60 * 1000);

        setInterval(() => downloadsHandler.limparTmpAntigos(10 * 60 * 1000), 5 * 60 * 1000);
        downloadsHandler.limparTmpAntigos(10 * 60 * 1000);

        schedulersIniciados = true;
        console.log('[Schedulers] Iniciados.');

        setTimeout(() => rodarAtualizacao(sock), 10000);
        setInterval(() => {
          rodarAtualizacao(sock).catch(e => console.error('⚠️ Erro na sincronização periódica de grupos:', e.message));
        }, 15 * 60 * 1000);
      }
    }
  });
}

// Exporta getBotSock para que a API possa disparar ações do socket no bot
function getBotSock() {
  return _botSock;
}

module.exports = {
  getBotSock,
  get sock() { return _botSock; },
};

// ─── Servidor Web ─────────────────────────────────────────────────────────────
const express = require('express');
const app     = express();
const port    = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(require('./utils/cors').corsMiddleware);

app.use(express.json({ limit: '1mb' }));

const { createInternalBotRouter } = require('./routes/internal-bot');
app.use('/internal/bot', createInternalBotRouter({
  getBotSock,
  synchronizeGroups: async sock => {
    const { rodarAtualizacao } = require('./scripts/atualizarGrupos');
    await rodarAtualizacao(sock);
  },
  invalidateGroupConfigCache: jid => require('./router').invalidateGrupoConfigCache(jid),
  setWelcome: (jid, text) => require('./handlers/grupo').setBemVindo(jid, text),
}));

app.get('/', (req, res) => res.send('Bot Online!'));

try {
  const apiRouter = require('./routes/api');
  app.use('/api', apiRouter);
  console.log('✅ API router carregado com sucesso');
} catch (err) {
  console.error('❌ ERRO AO CARREGAR API ROUTER:', err);
}

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Rota não encontrada.' });
});

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
  }
  console.error('[Servidor Web] Erro não tratado:', err);
  return res.status(500).json({ error: 'Erro interno do servidor.' });
});

app.listen(port, () => console.log(`🌐 Servidor web do bot rodando na porta ${port}`));

// ── Iniciar ───────────────────────────────────────────────────────────────────
async function main() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/piroquinhas';
  try {
    console.log('⏳ Conectando ao MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('✅ MongoDB conectado com sucesso!');
    await require('./utils/prefixos').hydratePrefixCache();
  } catch (err) {
    console.error('❌ Erro ao conectar ao MongoDB:', err.message);
    process.exit(1);
  }

  // A nova instância aguarda a antiga liberar o lock. Não desistir após 30s:
  // o Render pode encerrar a versão antiga só 60s depois da troca.
  const acquired = await acquireLockWithRetry({ acquireLock, getLockInfo });
  startHeartbeat(motivo => {
    _instanceLockLost = true;
    encerrarPorFalhaDeEstado(`lock exclusivo do WhatsApp perdido: ${motivo}`);
  });

  // O MongoDB é a fonte de verdade dos relacionamentos. Recuperá-los antes de
  // abrir o socket evita que mensagens cheguem enquanto o Map ainda está vazio.
  try {
    await hidratarRelacionamentos({
      Usuario,
      Relacionamento,
      relacionamentos,
      xpCasais: relacionamentoHandler.xpCasais,
    });
  } catch (err) {
    console.error('❌ Não foi possível restaurar os relacionamentos do MongoDB. O WhatsApp não será iniciado:', err.message);
    await releaseLock().catch(() => {});
    return;
  }

  // Só o processo que adquiriu o lock pode resetar os spawns automáticos.
  // A configuração de XP/níveis é persistente e não deve ser alterada no boot.
  try {
    const resultadoSpawn = await PetSpawn.desativarTodosNoBoot();
    console.log(
      `[PetScheduler] Inicialização segura: spawn automático OFF em ${resultadoSpawn.matchedCount ?? 0} grupo(s).`
    );
  } catch (err) {
    console.error(
      '❌ Não foi possível desativar os spawns automáticos. O bot do WhatsApp não será iniciado:',
      err.message
    );
    await releaseLock().catch(() => {});
    return;
  }

  iniciarBotProtegido();
}

main().catch(console.error);
