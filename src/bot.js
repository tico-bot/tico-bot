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
const Filho = require('./models/Filho');

// ─── Scripts & Utils ──────────────────────────────────────────────────────────
const { rodarAtualizacao } = require('./scripts/atualizarGrupos.js');
const { envolverSocketTico } = require('./services/tico-messages/socket');
const ticoScheduler = require('./services/tico-scheduler');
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

const {
  initPetScheduler,
  registerActiveGroup,
  iniciarAgendador,
  tratarSaidaPessoaAdotada,
} = require('./handlers/diversao');
const { initQuizRankingScheduler }                                   = require('./handlers/quizRanking');
const downloadsHandler                                               = require('./handlers/utilidade/downloads');
const { iniciarAgendadorAvisosEmprego, pararAgendadorAvisosEmprego } = require('./handlers/diversao/empregoAvisos');

// ─── Tico Logger ─────────────────────────────────────────────────────────────
const BotLog = require('./models/BotLog');
const { createBotLogger } = require('./services/tico-logger');
const ticoLogger = createBotLogger({ mongoose, BotLog });
ticoLogger.install();

// Mantém os métodos originais para logs internos do runtime e do Baileys.
const { log: _log, warn: _warn, error: _err } = ticoLogger.raw;
// ─── Diretórios ───────────────────────────────────────────────────────────────
const SESSION_DIR = path.resolve(__dirname, '../session');
if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });

let _botSock = null;
let _instanceLockLost = false;
const runtimeShutdown = createFatalShutdown({
  getSocket: () => _botSock,
  setSocket: socket => { _botSock = socket; },
  releaseLock,
  processRef: process,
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
registerProcessGuards({ processRef: process, saveData, releaseLock });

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

  // Popula o cache de nomes usado pelos comandos do Router.
  registerContactEvents(sock, { contactNames, getParticipantJids });

  // Votos de enquete
  const grupoHandler = require('./handlers/grupo');
  grupoHandler.registerPollVoteHandler(sock);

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
    logger: console,
  });

  // O Tico Runtime filtra cada evento e encaminha mensagens elegíveis ao Router.
  registerMessageUpsertEvent(sock, {
    shouldProcessMessageUpsert,
    isDuplicateMessageUpsert,
    handleMessage,
    logger: console,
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
      if (_instanceLockLost || runtimeShutdown.isShuttingDown()) return;
      pararAgendadorAvisosEmprego();
      republicaScheduler.pararCiclo();
      ticoScheduler.stopAll();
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
        iniciarAgendador();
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
        ticoScheduler.scheduleInterval('billing-maintenance', () => Promise.all([
          cobrancaHandler.processBillingMaintenance(sock).catch(error => {
            console.error('[cobranca] Erro na verificação das mensalidades:', error.message);
          }),
          ticoVipHandler.processVipBackupMaintenance(sock).catch(error => {
            console.error('[TicoVIP] Erro nos backups automáticos:', error.message);
          }),
        ]), 15 * 60 * 1000);

        ticoScheduler.scheduleInterval(
          'download-temp-cleanup',
          () => downloadsHandler.limparTmpAntigos(10 * 60 * 1000),
          5 * 60 * 1000,
        );
        downloadsHandler.limparTmpAntigos(10 * 60 * 1000);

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
const express = require('express');
const app     = express();
const port    = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(require('./services/tico-security/cors').corsMiddleware);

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
