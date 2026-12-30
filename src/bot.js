/**
 * WhatsApp Sticker Bot – Tico
 * bot.js principal – Integrado com o router modular (router.js)
 */
require('dotenv').config();

const { resolveTicoInstanceConfig } = require('./config/tico-runtime-instance');
const TICO_INSTANCE_CONFIG = resolveTicoInstanceConfig(process.env);
if (TICO_INSTANCE_CONFIG.role === 'secondary') {
  process.env.TICO_INSTANCE_ROLE = 'secondary';
  process.env.TICO_INSTANCE_ID = TICO_INSTANCE_CONFIG.instanceId;
}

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
const { Boom }  = require('@hapi/boom');
const pino      = require('pino');
const QRCode    = require('qrcode');
const mongoose  = require('mongoose');
const { aplicarIsolamentoColecoes } = require('./services/tico-vip-comunidade/isolamento-colecoes');
aplicarIsolamentoColecoes({
  mongoose,
  role: TICO_INSTANCE_CONFIG.role,
  instanceId: TICO_INSTANCE_CONFIG.instanceId,
});
const { useMongoAuthState, clearMongoAuthState, removeSessionsForUser } = require('./mongoAuthState');
const PetSpawn  = require('./models/PetSpawn');
const GrupoConfig = require('./models/GrupoConfig');
const CarteiraGrupo = require('./models/CarteiraGrupo');
const Filho = require('./models/Filho');

// ─── Scripts & Utils ──────────────────────────────────────────────────────────
const { rodarAtualizacao } = require('./scripts/atualizarGrupos.js');
const { envolverSocketTico } = require('./services/tico-messages/socket');
const ticoScheduler = require('./services/tico-scheduler');
const empresasSistemaCLT = require('./services/trabalho/empresas-sistema.service');
const {
  registerProcessGuards,
  createFatalShutdown,
  registerMessageUpsertEvent,
  registerContactEvents,
  registerGroupParticipantsUpdateEvent,
} = require('./services/tico-runtime');
const { acquireLock, startHeartbeat, releaseLock, getLockInfo } = require('./utils/instanceLock');
const { acquireLockWithRetry } = require('./utils/acquireLockWithRetry');
const { installTicoStickerMetadata } = require('./services/tico-media/sticker-metadata');
const antiDeleteService = require('./services/tico-security/anti-delete');
const antiEditService = require('./services/tico-security/anti-edit');
const { installGroupQueryCache, invalidateGroupQueryCache } = require('./utils/group-query-cache');
const { getGroupMetadataCached, invalidateGroupMetadataCached, clearGroupMetadataCache } = require('./handlers/grupo/helpers');
const { saveData, stopPersistence, relacionamentos } = require('./utils/persistence');
const Usuario = require('./models/Usuario');
const Relacionamento = require('./models/Relacionamento');
const { hidratarRelacionamentos } = require('./utils/relacionamentos');
const relacionamentoHandler = require('./handlers/relacionamento');

// ─── Router & Handlers ────────────────────────────────────────────────────────
// Fix #3: Conectado ao router.js modular!
const {
  handleMessage,
  processObservedMessageForFilters,
  consultRecentGroupStatusesForInvisibleMessage,
  setBotJid,
  contactNames,
} = require('./router');
const { createTicoSentinelaRuntime, normalizePairingPhoneNumber } = require('./services/tico-sentinela');
const {createTicoSentinelaManager}=require('./services/tico-sentinela/manager');
const republicaScheduler = require('./handlers/republica');
const { processarBemVindo }       = require('./handlers/grupo');
const { shouldProcessMessageUpsert } = require('./handlers/utilidade/play-interactive');
const { createMessageUpsertDeduper } = require('./utils/message-upsert-deduper');
const atividadeSemanalHandler = require('./handlers/grupo/atividade-semanal');
const natalHandler = require('./handlers/extras/natal');
const { iniciarAgendadorAutoFechar } = require('./handlers/grupo/autofechar');

const {
  initPetScheduler,
  registerActiveGroup,
  iniciarAgendador,
  tratarSaidaPessoaAdotada,
} = require('./handlers/diversao');
const { initQuizRankingScheduler }                                   = require('./handlers/quizRanking');
const downloadsHandler                                               = require('./handlers/utilidade/downloads');


// ─── Tico Logger ─────────────────────────────────────────────────────────────
const BotLog = require('./models/BotLog');
const { createBotLogger } = require('./services/tico-logger');
const { createAntiLinkAuditLogger } = require('./services/tico-security/anti-link-audit');
const { groupStatusWatch } = require('./services/tico-security/group-status-watch');
const ticoLogger = createBotLogger({ mongoose, BotLog });
ticoLogger.install();
const antiLinkAudit = createAntiLinkAuditLogger({
  BotLog,
  logger: console,
  enabled: String(process.env.TICO_ANTILINK_AUDIT_MODE || '').trim().toLowerCase() === 'investigation',
});

// Mantém os métodos originais para logs internos do runtime e do Baileys.
const { log: _log, warn: _warn, error: _err } = ticoLogger.raw;
// ─── Diretórios ───────────────────────────────────────────────────────────────
const SESSION_DIR = path.resolve(__dirname, '..', TICO_INSTANCE_CONFIG.sessionDirectory);
if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });
const QR_CODE_FILE = path.resolve(__dirname, '..', TICO_INSTANCE_CONFIG.qrCodeFile);

let _botSock = null;
let _sentinelaRuntime = null;
const pendingPrimaryCredsSaves = new Set();

async function waitForPrimaryCredsSaves() {
  // Pode surgir outra actualização enquanto uma gravação anterior termina.
  while (pendingPrimaryCredsSaves.size > 0) {
    await Promise.all([...pendingPrimaryCredsSaves]);
  }
}

let _instanceLockLost = false;
let _gracefulShutdownRequested = false;
let _instanceHeartbeatTimer = null;

async function startTicoSentinelaRuntime() {
  if (TICO_INSTANCE_CONFIG.role!=='primary'||_sentinelaRuntime||_gracefulShutdownRequested||_instanceLockLost) return false;

  const sentinelaLogger = {
    log: (...args) => console.log(...args),
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args),
    baileys: pino({ level: 'error' }),
  };
  const runtime = createTicoSentinelaManager({
    role:TICO_INSTANCE_CONFIG.role,
    createRuntime:createTicoSentinelaRuntime,
    logger:sentinelaLogger,
    dependencies:{
      makeWASocket,
      resolveWhatsAppVersion: () => resolveWhatsAppVersion({
        fetchBaileysVersion: fetchLatestBaileysVersion,
        excludeVersions: [..._rejectedWaVersions],
      }),
      useMongoAuthState,
      clearMongoAuthState,
      getAdminSocket: () => _botSock,
      processObservedMessageForFilters,
      consultRecentGroupStatusesForInvisibleMessage,
      groupStatusWatch,
      antiLinkAudit,
      antiDeleteService,
      antiEditService,
      Boom,
      DisconnectReason,
    },
  });
  _sentinelaRuntime = runtime;
  try {
    return await runtime.start();
  } catch (error) {
    console.error('[Tico Sentinela] Não foi possível iniciar a sessão observadora:', error?.message || error);
    return false;
  }
}

async function stopTicoSentinelaRuntime() {
  const runtime = _sentinelaRuntime;
  if (!runtime) return false;
  try {
    await runtime.stop();
    return true;
  } catch (error) {
    console.error('[Tico Sentinela] Falha ao encerrar a sessão observadora:', error?.message || error);
    return false;
  }finally{if(_sentinelaRuntime===runtime)_sentinelaRuntime=null;}
}

let primaryConnection;
function reportInstanceHealth(connectionStatus) {
  if (connectionStatus) primaryConnection = connectionStatus;
  if (TICO_INSTANCE_CONFIG.role !== 'secondary' ||
      typeof process.send !== 'function' ||
      !process.connected) return;

  try {
    process.send({
      type: 'tico:health',
      instanceId: TICO_INSTANCE_CONFIG.instanceId,
      connectionStatus: connectionStatus ||
        (_botSock?.user ? 'connected' : 'connecting'),
      pid: process.pid,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  } catch (error) {
    console.error('[Runtime] Não foi possível enviar heartbeat:', error?.message || error);
  }
}

if (TICO_INSTANCE_CONFIG.role === 'secondary') {
  process.on('message', async message => {
    if (message?.type !== 'tico:community-identity-refresh' ||
        message.instanceId !== TICO_INSTANCE_CONFIG.instanceId || !_botSock?.user) return;
    try {
      const result = await require('./services/tico-vip-comunidade/gestao-identidade')
        .applyCommunityBotIdentity(_botSock, { instanceId: TICO_INSTANCE_CONFIG.instanceId });
      if (!result.ok) {
        console.error('[Tico VIP Comunidade] Atualização de identidade recusada:', result.reason);
      }
    } catch (error) {
      console.error('[Tico VIP Comunidade] Falha ao aplicar identidade:', error?.message || error);
    }
  });
}

function startInstanceHealthReporting() {
  if (TICO_INSTANCE_CONFIG.role !== 'secondary' ||
      typeof process.send !== 'function' ||
      _instanceHeartbeatTimer) return;

  reportInstanceHealth('starting');
  _instanceHeartbeatTimer = setInterval(() => reportInstanceHealth(), 10_000);
  _instanceHeartbeatTimer.unref?.();
}

async function cleanupManagedCommunityRuntime() {
  if (TICO_INSTANCE_CONFIG.role !== 'primary') return;

  try {
    const { shutdownSecondaryInstances } = require('./services/tico-vip-comunidade/gerenciador-instancias');
    await shutdownSecondaryInstances({ signal: 'SIGTERM', timeoutMs: 15_000 });
  } catch (error) {
    console.error('[Runtime] Falha ao encerrar as instâncias secundárias:', error?.message || error);
  }

  try {
    const { closeSecondaryDatabase } = require('./services/tico-vip-comunidade/conexao-secundaria');
    await closeSecondaryDatabase();
  } catch (error) {
    console.error('[Runtime] Falha ao fechar a conexão de comunidades:', error?.message || error);
  }
}

const runtimeShutdown = createFatalShutdown({
  getSocket: () => _botSock,
  setSocket: socket => { _botSock = socket; },
  releaseLock,
  processRef: process,
  beforeExit: async () => {
    await waitForPrimaryCredsSaves();
    await stopTicoSentinelaRuntime();
    await cleanupManagedCommunityRuntime();
  },
  logger: console,
});
const encerrarPorFalhaDeEstado = runtimeShutdown.shutdown;
const isDuplicateMessageUpsert = createMessageUpsertDeduper();
let _activeWaVersion = null;
const _rejectedWaVersions = new Set();

const {
  getParticipantJids,
  normalizarJidUsuario,
  normalizarJidComDominio,
  resolveIdentityAliases,
} = require('./utils/identity');

// ─── Tico Runtime: protecções do processo ─────────────────────────────────────
registerProcessGuards({
  processRef: process,
  saveData,
  releaseLock,
  gracefulShutdown: async signal => {
    _gracefulShutdownRequested = true;
    _instanceLockLost = true;
    console.log(`[Runtime] Encerrando instância ${TICO_INSTANCE_CONFIG.instanceId} (${signal})...`);
    reportInstanceHealth('stopping');
    if (_instanceHeartbeatTimer) {
      clearInterval(_instanceHeartbeatTimer);
      _instanceHeartbeatTimer = null;
    }

    try { ticoScheduler.stopAll(); } catch (error) {
      console.error('[Runtime] Falha ao parar o Tico Scheduler:', error?.message || error);
    }
    try { republicaScheduler.pararCiclo(); } catch (error) {
      console.error('[Runtime] Falha ao parar o ciclo da República:', error?.message || error);
    }

    const activeSocket = _botSock;
    _botSock = null;
    try { activeSocket?.end?.(new Error('Encerramento solicitado pelo gerenciador de instâncias.')); } catch (error) {
      console.error('[Runtime] Falha ao fechar o socket WhatsApp:', error?.message || error);
    }
    await waitForPrimaryCredsSaves();
    await stopTicoSentinelaRuntime();

    saveData();
    stopPersistence();
    await require('./services/tico-group-statistics').defaultStatistics.flush(5000);

    await cleanupManagedCommunityRuntime();

    await releaseLock();
    await mongoose.disconnect();
  },
});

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

// O encerramento fatal e a protecção contra duplicação pertencem ao Tico Runtime.

async function iniciarBotProtegido() {
  if (_instanceLockLost || _gracefulShutdownRequested) return;
  try {
    await startBot();
  } catch (error) {
    encerrarPorFalhaDeEstado('falha ao iniciar ou restaurar a autenticação', error);
  }
}

// ─── Iniciar bot ───────────────────────────────────────────────────────────────
async function startBot() {
  if (_instanceLockLost || _gracefulShutdownRequested) return;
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
    getMessage: key => require('./services/tico-scheduler/agenda-polls').polls.getMessage(key).catch(()=>undefined),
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
    // O EventEmitter não aguarda listeners assíncronos. Acompanhar as gravações
    // permite que os encerramentos gracioso e preventivo esperem o MongoDB.
    const pendingSave = Promise.resolve()
      .then(() => saveCreds())
      .catch(error => {
        encerrarPorFalhaDeEstado('não foi possível persistir as credenciais do WhatsApp', error);
      });
    pendingPrimaryCredsSaves.add(pendingSave);
    pendingSave.then(() => pendingPrimaryCredsSaves.delete(pendingSave));
  });

  // Popula o cache de nomes usado pelos comandos do Router.
  registerContactEvents(sock, { contactNames, getParticipantJids });

  // Votos de enquete
  const grupoHandler = require('./handlers/grupo');
  grupoHandler.registerPollVoteHandler(sock);
  require('./services/tico-runtime/community-board-events').registerCommunityBoardEvents(sock);

  // Anti-Delete e Anti-Edit usam listeners próprios e independentes de upsert/update.
  antiDeleteService.register(sock);
  antiEditService.register(sock);

  // Centraliza os efeitos de entrada/saída sem alterar a ordem do evento Baileys.
  registerGroupParticipantsUpdateEvent(sock, {
    invalidateGroupMetadataCached,
    atividadeSemanalHandler,
    relacionamentoHandler,
    relacionamentos,
    saveData,
    processarBemVindo,
    getParticipantJids,
    normalizarJidUsuario,
    normalizarJidComDominio,
    resolveIdentityAliases,
    Filho,
    CarteiraGrupo,
    GrupoConfig,
    tratarSaidaPessoaAdotada,
    onAgendaLeave: (jid,ids,options)=>require('./services/tico-scheduler/agenda-events').events.removeParticipants(jid,ids,options),
    onSeasonLeave:(jid,ids,options)=>require('./services/tico-season-service').seasonLifecycle.groupLeave(jid,ids,options),
    onCommunityGameLeave:(jid,ids,options)=>require('./services/tico-community-games').communityGames.groupLeave(jid,ids,options),
    onCommunityBoardLeave:(jid,ids,options)=>require('./services/tico-community-board').communityBoard.groupLeave(jid,ids,options),
    onGroupReportLeave:(jid,ids,options)=>require('./services/tico-group-statistics').defaultStatistics.groupLeave(jid,ids,options),
    logger: console,
  });

  // O Tico Runtime filtra cada evento e encaminha mensagens elegíveis ao Router.
  registerMessageUpsertEvent(sock, {
    shouldProcessMessageUpsert,
    isDuplicateMessageUpsert,
    handleMessage,
    antiLinkAudit,
    groupStatusWatch,
    logger: console,
  });

  // Conexão
  let schedulersIniciados = false;
  let pairingCodeRequested = false;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      if (TICO_INSTANCE_CONFIG.role === 'primary') {
        if (state?.creds?.registered !== true && !pairingCodeRequested) {
          pairingCodeRequested = true;
          const pairingPhoneNumber = normalizePairingPhoneNumber(process.env.TICO_PRIMARY_PHONE_NUMBER);

          if (!pairingPhoneNumber) {
            console.error('[Tico Principal] Configure TICO_PRIMARY_PHONE_NUMBER no .env (número internacional, apenas dígitos) para gerar o código de pareamento.');
          } else if (typeof sock.requestPairingCode !== 'function') {
            console.error('[Tico Principal] Esta versão do Baileys não disponibiliza requestPairingCode().');
          } else {
            try {
              const pairingCode = await sock.requestPairingCode(pairingPhoneNumber);
              if (sock !== _botSock || _instanceLockLost || runtimeShutdown.isShuttingDown()) return;

              const border = '═'.repeat(56);
              const centralizar = value => {
                const texto = String(value);
                const espacos = Math.max(0, 56 - texto.length);
                const esquerda = Math.floor(espacos / 2);
                return '║' + ' '.repeat(esquerda) + texto + ' '.repeat(espacos - esquerda) + '║';
              };
              const codigoDestacado = 'CÓDIGO: ' + pairingCode;
              const espacosCodigo = Math.max(0, 56 - codigoDestacado.length);
              const esquerdaCodigo = Math.floor(espacosCodigo / 2);

              console.log('\n\x1b[1;96m╔' + border + '╗\x1b[0m');
              console.log('\x1b[1;96m' + centralizar('TICO PRINCIPAL — PAREAMENTO WHATSAPP') + '\x1b[0m');
              console.log('\x1b[1;96m╠' + border + '╣\x1b[0m');
              console.log('\x1b[1;97;42m' + ' '.repeat(esquerdaCodigo) + codigoDestacado + ' '.repeat(espacosCodigo - esquerdaCodigo) + '\x1b[0m');
              console.log('\x1b[1;96m╚' + border + '╝\x1b[0m');
              console.log('\x1b[1;97mWhatsApp > Dispositivos conectados > Conectar dispositivo > Conectar com número de telefone.\x1b[0m');
              console.log('\x1b[1;93mO código será mostrado neste terminal para introdução no telemóvel da conta principal.\x1b[0m\n');
            } catch (err) {
              console.error('[Tico Principal] Erro ao solicitar o código de pareamento:', err?.message || err);
            }
          }
        }
      } else {
        console.log('\n📱 Escaneie o QR Code:\n');
        try {
          console.log(await QRCode.toString(qr, { type: 'terminal', small: true }));
          await QRCode.toFile(QR_CODE_FILE, qr, { width: 400 });
        } catch (err) {
          console.error('[QRCode] Erro ao gerar QR:', err.message);
        }
      }
    }

    if (connection === 'close') {
      invalidateGroupQueryCache(sock);
      clearGroupMetadataCache();
      if (_instanceLockLost || runtimeShutdown.isShuttingDown()) return;
      republicaScheduler.pararCiclo();
      ticoScheduler.stopAll();
      schedulersIniciados = false;
      _botSock = null;
      reportInstanceHealth('connecting');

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
        await waitForPrimaryCredsSaves();
        await stopTicoSentinelaRuntime();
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
        console.error(
          '🚪 Sessão encerrada no WhatsApp (loggedOut - 401). ' +
          'As credenciais do Tico Principal foram preservadas; a limpeza exige solicitação explícita.',
        );
        await waitForPrimaryCredsSaves();
        await stopTicoSentinelaRuntime();
        saveData();
        stopPersistence();
        await cleanupManagedCommunityRuntime();
        await releaseLock();
        await mongoose.disconnect();
        console.error(
          '[Tico Principal] Reconexão automática suspensa. Não será gerado novo código nem apagada a sessão automaticamente.',
        );
        process.exit(0);
      }
    }

    if (connection === 'open') {
      const botIdentidades = getParticipantJids(sock.user);
      const bJid = botIdentidades[0] || null;
      _rejectedWaVersions.clear();
      setBotJid(botIdentidades);

      if (TICO_INSTANCE_CONFIG.role === 'secondary') {
        try {
          const identityResult = await require('./services/tico-vip-comunidade/gestao-identidade')
            .applyCommunityBotIdentity(sock, { instanceId: TICO_INSTANCE_CONFIG.instanceId });
          if (!identityResult.ok) {
            console.error('[Tico VIP Comunidade] Sessão secundária recusada:', identityResult.reason);
            reportInstanceHealth('number_mismatch');
            return;
          }
        } catch (error) {
          console.error('[Tico VIP Comunidade] Não foi possível validar a identidade da sessão:', error?.message || error);
          reportInstanceHealth('number_mismatch');
          return;
        }
      }

      reportInstanceHealth('connected');
      console.log(`✅ Bot conectado! JID: ${bJid || 'indisponível'}\n`);

      // A Sentinela abre uma sessão independente e exclusivamente observadora.
      // Os filtros e todas as consequências continuam sob responsabilidade do Bot.
      startTicoSentinelaRuntime().catch(error => {
        console.error('[Tico Sentinela] Falha inesperada ao iniciar:', error?.message || error);
      });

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

        const agendaEvents=require('./services/tico-scheduler/agenda-events').events;
        const agendaReminders=require('./services/tico-scheduler/agenda-reminders').reminders;
        const agendaPolls=require('./services/tico-scheduler/agenda-polls').polls;
        const isAgendaCurrent=()=>sock===_botSock&&!runtimeShutdown.isShuttingDown()&&!_instanceLockLost;
        ticoScheduler.scheduleInterval('agenda:'+TICO_INSTANCE_CONFIG.instanceId,async()=>{
          if(!isAgendaCurrent())return;
          await agendaEvents.tick(sock,{isCurrent:isAgendaCurrent}).catch(error=>console.warn('[Agenda] Eventos:',error?.code||error?.name));
          await agendaReminders.processDue(sock,{isCurrent:isAgendaCurrent,validateEvent:agendaEvents.validateDelivery}).catch(error=>console.warn('[Agenda] Lembretes:',error?.code||error?.name));
          await agendaPolls.expire().catch(error=>console.warn('[Agenda] Enquetes:',error?.code||error?.name));
        },30000,{runImmediately:true,initialDelayMs:0});
        const {TICK_MS:communityGameTickMs}=require('./services/tico-scheduler/community-games');
        ticoScheduler.scheduleInterval('community-games:'+TICO_INSTANCE_CONFIG.instanceId,()=>require('./services/tico-community-games').communityGames.tick(sock,{isCurrent:isAgendaCurrent}),communityGameTickMs,{runImmediately:true,initialDelayMs:0});
        ticoScheduler.scheduleInterval('seasons:'+TICO_INSTANCE_CONFIG.instanceId,()=>require('./services/tico-season-service').seasonLifecycle.tick(sock,{isCurrent:isAgendaCurrent}),60000,{runImmediately:true,initialDelayMs:0});
        ticoScheduler.scheduleInterval('creature-encounters:'+TICO_INSTANCE_CONFIG.instanceId,()=>{const current=_botSock;return require('./services/tico-scheduler/creature-encounters').encounters.tick(current,{isCurrent:()=>current===_botSock&&!runtimeShutdown.isShuttingDown()&&!_instanceLockLost});},60000,{initialDelayMs:30000,runImmediately:false});
        initPetScheduler(sock);
        atividadeSemanalHandler.iniciarAgendadorAtividade(sock);

        if (TICO_INSTANCE_CONFIG.role === 'secondary') {
          const communityScheduledMessages = require('./services/tico-vip-comunidade/mensagens-programadas-runtime');
          ticoScheduler.scheduleInterval(
            'community-scheduled-messages:' + TICO_INSTANCE_CONFIG.instanceId,
            () => communityScheduledMessages.processDueMessages(sock).catch(error => {
              console.error('[Tico VIP Comunidade] Erro nas mensagens programadas:', error?.message || error);
            }),
            communityScheduledMessages.SCHEDULE_INTERVAL_MS,
            { initialDelayMs: 0, runImmediately: true },
          );
        } else {
          const communityScheduledMessages = require('./services/tico-vip-comunidade/mensagens-programadas-runtime');
          const lifetimeGrants = require('./config/tico-vip-comunidade-vitalicio')
            .TICO_VIP_COMUNIDADE_LIFETIME_GRANTS;
          if (lifetimeGrants.length) {
            ticoScheduler.scheduleInterval(
              'community-lifetime-grant-scheduled-messages',
              () => communityScheduledMessages.processDueLifetimeGrantMessages(sock).catch(error => {
                console.error('[Tico VIP Comunidade] Erro nos agendamentos vitalícios:', error?.message || error);
              }),
              communityScheduledMessages.SCHEDULE_INTERVAL_MS,
              { initialDelayMs: 0, runImmediately: true },
            );
          }
        }
        initQuizRankingScheduler(sock, new Set());
        ticoScheduler.scheduleInterval(
          'natal-event-deadline-announcements',
          () => natalHandler.processarAnunciosEncerramentoPendentes(sock, 50).catch(error => {
            console.error('[Natal] Erro ao processar encerramentos programados:', error?.message || error);
          }),
          30_000,
          { initialDelayMs: 0, runImmediately: true },
        );
        iniciarAgendador();
        republicaScheduler.iniciarCiclo(sock);

        const cobrancaHandler = require('./handlers/cobranca');
        const ticoVipHandler = require('./handlers/tico-vip');
        cobrancaHandler.processBillingMaintenance(sock).catch(error => {
          console.error('[cobranca] Erro na verificação inicial das mensalidades:', error.message);
        });
        ticoVipHandler.processVipBackupMaintenance(sock).catch(error => {
          console.error('[TicoVIP] Erro nos backups automáticos iniciais:', error.message);
        });
        ticoScheduler.scheduleInterval('billing-maintenance', () => Promise.all([
          cobrancaHandler.processBillingMaintenance(sock).catch(error => {
            console.error('[cobranca] Erro na verificação das mensalidades:', error.message);
          }),
          ticoVipHandler.processVipBackupMaintenance(sock).catch(error => {
            console.error('[TicoVIP] Erro nos backups automáticos:', error.message);
          }),
        ]), 15 * 60 * 1000);

        if (TICO_INSTANCE_CONFIG.role === 'primary') {
          cobrancaHandler.processCommunityBillingMaintenance(sock).catch(error => {
            console.error('[Tico VIP Comunidade] Erro na manutenção das assinaturas:', error.message);
          });
          ticoScheduler.scheduleInterval(
            'community-billing-maintenance',
            () => cobrancaHandler.processCommunityBillingMaintenance(sock).catch(error => {
              console.error('[Tico VIP Comunidade] Erro na manutenção das assinaturas:', error.message);
            }),
            15 * 60 * 1000,
            { initialDelayMs: 30_000 },
          );
        }

        ticoScheduler.scheduleInterval(
          'download-temp-cleanup',
          () => downloadsHandler.limparTmpAntigos(10 * 60 * 1000),
          5 * 60 * 1000,
        );
        downloadsHandler.limparTmpAntigos(10 * 60 * 1000);
        empresasSistemaCLT.iniciarAgendador(sock);

        schedulersIniciados = true;
        console.log('[Schedulers] Iniciados.');

        ticoScheduler.scheduleInterval(
          'group-sync',
          () => rodarAtualizacao(sock).catch(error => {
            console.error('⚠️ Erro na sincronização periódica de grupos:', error.message);
          }),
          15 * 60 * 1000,
          { initialDelayMs: 10_000 },
        );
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
const { createApp } = require('./routes/app');
const app = createApp({ getBotSock, getConnection: () => primaryConnection });
const port = process.env.PORT || 3000;

if (TICO_INSTANCE_CONFIG.role === 'primary' || process.env.TICO_INSTANCE_WEB_SERVER === '1') {
  app.listen(port, () => console.log(`🌐 Servidor web do bot rodando na porta ${port}`));
} else {
  console.log('🌐 Servidor web desativado nesta instância secundária para evitar conflito de portas.');
}

// ── Iniciar ───────────────────────────────────────────────────────────────────
async function main() {
  const mongoUri = TICO_INSTANCE_CONFIG.mongoUri;
  try {
    console.log('⏳ Conectando ao MongoDB (' + TICO_INSTANCE_CONFIG.role + (TICO_INSTANCE_CONFIG.role === 'secondary' ? ':' + TICO_INSTANCE_CONFIG.instanceId : '') + ')...');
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
  startInstanceHealthReporting();

  // O processo principal recupera as instâncias comunitárias ativas do único
  // banco secundário compartilhado. Falhas nessa infraestrutura não derrubam
  // o número principal nem impedem sua conexão ao WhatsApp.
  if (TICO_INSTANCE_CONFIG.role === 'primary') {
    try {
      const { synchronizeActiveCommunities } = require('./services/tico-vip-comunidade/runtime');
      const resultadoComunidades = await synchronizeActiveCommunities();
      console.log(
        '[Tico VIP Comunidade] Sincronização concluída: ' +
        resultadoComunidades.activeSubscriptions + ' assinatura(s) ativa(s).'
      );
    } catch (error) {
      console.error(
        '[Tico VIP Comunidade] Não foi possível sincronizar as instâncias secundárias:',
        error?.message || error
      );
    }
  }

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
