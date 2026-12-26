'use strict';

const SENTINELA_AUTH_NAMESPACE = 'tico-sentinela:';
const BASE_RECONNECT_DELAY_MS = 3_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const { isGroupStatusPost } = require('../tico-security/message-filter-moderation');
const { isRecentGroupStatusPost } = require('../tico-messages/upsert-policy');

function createTicoSentinelaRuntime({
  makeWASocket,
  resolveWhatsAppVersion,
  useMongoAuthState,
  clearMongoAuthState,
  getAdminSocket,
  processObservedMessageForFilters,
  antiDeleteService = null,
  antiEditService = null,
  antiLinkAudit = null,
  groupStatusWatch = null,
  consultRecentGroupStatusesForInvisibleMessage = null,
  QRCode,
  Boom,
  DisconnectReason,
  logger = console,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  if (typeof makeWASocket !== 'function' ||
      typeof resolveWhatsAppVersion !== 'function' ||
      typeof useMongoAuthState !== 'function' ||
      typeof clearMongoAuthState !== 'function' ||
      typeof getAdminSocket !== 'function' ||
      typeof processObservedMessageForFilters !== 'function') {
    throw new TypeError('Dependências inválidas para iniciar o Tico Sentinela.');
  }

  let socket = null;
  let disposed = false;
  let connecting = false;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let generation = 0;
  let unregisterEvents = null;

  function scheduleReconnect(delay = null) {
    if (disposed || reconnectTimer) return;
    const backoff = Math.min(MAX_RECONNECT_DELAY_MS, BASE_RECONNECT_DELAY_MS * (2 ** Math.min(reconnectAttempt, 4)));
    const waitMs = Number.isFinite(delay) ? delay : backoff;
    reconnectAttempt += 1;
    reconnectTimer = setTimeoutFn(() => {
      reconnectTimer = null;
      start().catch(error => {
        logger.error('[Tico Sentinela] Falha ao reconectar:', error?.message || error);
        scheduleReconnect();
      });
    }, waitMs);
    reconnectTimer?.unref?.();
    logger.warn('[Tico Sentinela] Próxima tentativa de conexão em ' + Math.ceil(waitMs / 1000) + 's.');
  }

  async function start() {
    if (disposed || connecting || socket) return false;
    connecting = true;
    const currentGeneration = ++generation;
    try {
      const { state, saveCreds } = await useMongoAuthState({
        namespace: SENTINELA_AUTH_NAMESPACE,
        onStorageError: (error, operation) => logger.error(
          '[Tico Sentinela] Erro ao ' + operation + ':', error?.message || error,
        ),
      });
      const { version, source } = await resolveWhatsAppVersion();
      if (disposed || currentGeneration !== generation) return false;

      const nextSocket = makeWASocket({
        version,
        auth: state,
        logger: logger.baileys || logger,
        browser: ['Ubuntu', 'Chrome-Sentinela', '1.0.0'],
        markOnlineOnConnect: false,
      });
      socket = nextSocket;

      const onCredsUpdate = () => {
        saveCreds().catch(error => logger.error(
          '[Tico Sentinela] Não foi possível guardar as credenciais:', error?.message || error,
        ));
      };
      const onMessagesUpsert = async ({ messages, type } = {}) => {
        if (!Array.isArray(messages)) return;
        for (const message of messages) {
          if (!message?.key?.remoteJid?.endsWith('@g.us')) continue;

          const adminSocket = getAdminSocket();
          // Guarda Status recentes e compara eventos com o socket administrador.
          // Só uma mensagem notify, recente e exclusiva da Sentinela dispara a consulta.
          const visibilityObservation = groupStatusWatch?.registerSentinelaMessage?.(message, { type });
          if (visibilityObservation?.shouldHandle && typeof consultRecentGroupStatusesForInvisibleMessage === 'function') {
            visibilityObservation.promise.then(async result => {
              if (!result?.sentinelaOnly) return null;
              const currentAdminSocket = getAdminSocket();
              if (!currentAdminSocket?.user) return null;
              const lookupResult = await consultRecentGroupStatusesForInvisibleMessage(currentAdminSocket, message);
              logger.log(
                '[Tico Sentinela] Mensagem não recebida pelo socket administrador; Status recentes consultados=' +
                Number(lookupResult?.consulted || 0),
              );
              return lookupResult;
            }).catch(error => {
              logger.error('[Tico Sentinela] Falha ao consultar Status após mensagem exclusiva da sessão observadora:', error?.message || error);
            });
          }
          const groupStatusPost = isGroupStatusPost(message);
          const groupStatusRecent = groupStatusPost && isRecentGroupStatusPost(message);
          const elegivelPorPolitica = type === 'notify'
            ? (!groupStatusPost || groupStatusRecent)
            : type === 'append' && groupStatusRecent;
          const fromMe = message.key.fromMe === true;
          const payloadDisponivel = Boolean(message.message);
          const socketPrincipalDisponivel = Boolean(adminSocket?.user);
          const elegivelParaProcessamento =
            elegivelPorPolitica && !fromMe && payloadDisponivel && socketPrincipalDisponivel;
          const motivoElegibilidade = !elegivelPorPolitica
            ? (groupStatusPost
                ? 'status-grupo-fora-da-validade'
                : 'upsert-nao-elegivel')
            : fromMe
              ? 'mensagem-propria'
              : !payloadDisponivel
                ? 'payload-nao-descodificado'
                : !socketPrincipalDisponivel
                  ? 'socket-principal-indisponivel'
                  : type === 'append' && groupStatusPost
                    ? 'status-grupo-append'
                    : 'elegivel';

          // Guarda toda a recepção de grupo antes de decidir se o evento será
          // encaminhado. Append histórico comum é auditado, mas só Status de grupo
          // recente pode atravessar a política de processamento.
          const contextoAuditoria = antiLinkAudit?.registrarRecepcaoSocket?.({
            origemSocket: 'sentinela',
            tipoUpsert: type,
            message,
            elegivelPorPolitica,
            elegivelParaProcessamento,
            motivoElegibilidade,
            socketPrincipalDisponivel,
          });

          if (!elegivelPorPolitica || fromMe || !payloadDisponivel) continue;

          // Status de grupo segue exclusivamente pelo pipeline de moderação.
          // Não o armazenamos como mensagem comum no Anti-Delete/Anti-Edit.
          // As mensagens comuns continuam apenas observadas por esses filtros.
          if (!groupStatusPost) {
            try {
              await antiDeleteService?.captureMessage?.(message);
            } catch (error) {
              logger.error('[Tico Sentinela] Falha na captura do Anti-Delete:', error?.message || error);
            }
            try {
              await antiEditService?.captureMessage?.(message);
            } catch (error) {
              logger.error('[Tico Sentinela] Falha na captura do Anti-Edit:', error?.message || error);
            }
          }

          if (!adminSocket?.user) continue;
          try {
            const routerResult = await processObservedMessageForFilters(adminSocket, message, {
              antiLinkAudit,
              auditContext: contextoAuditoria || null,
            });
            antiLinkAudit?.registrarEncaminhamento?.({
              contexto: contextoAuditoria,
              sucesso: true,
              motivo: routerResult === false
                ? 'roteador-concluiu-sem-indicar-acao'
                : 'roteador-concluiu',
            });
          } catch (error) {
            antiLinkAudit?.registrarEncaminhamento?.({
              contexto: contextoAuditoria,
              sucesso: false,
              motivo: error?.code || error?.name || 'erro-no-roteador',
            });
            logger.error('[Tico Sentinela] Falha ao encaminhar evento aos filtros:', error?.message || error);
          }
        }
      };

      const onMessagesUpdate = async updates => {
        const adminSocket = getAdminSocket();
        if (!adminSocket?.user || !Array.isArray(updates)) return;
        try {
          await antiDeleteService?.handleMessagesUpdate?.(adminSocket, updates);
        } catch (error) {
          logger.error('[Tico Sentinela] Falha no filtro Anti-Delete:', error?.message || error);
        }
        try {
          await antiEditService?.handleMessagesUpdate?.(adminSocket, updates);
        } catch (error) {
          logger.error('[Tico Sentinela] Falha no filtro Anti-Edit:', error?.message || error);
        }
      };

      const onConnectionUpdate = async ({ connection, lastDisconnect, qr } = {}) => {
        if (currentGeneration !== generation || socket !== nextSocket) return;
        if (qr && QRCode?.toString) {
          try {
            logger.log('\n🛡️ TICO SENTINELA — ESCANEIE O QR CODE COM O NÚMERO SECUNDÁRIO:\n');
            logger.log(await QRCode.toString(qr, { type: 'terminal', small: true }));
          } catch (error) {
            logger.error('[Tico Sentinela] Não foi possível apresentar o QR Code:', error?.message || error);
          }
        }
        if (connection === 'open') {
          reconnectAttempt = 0;
          logger.log('[Tico Sentinela] Conectado. Sessão observadora activa; nenhum comando será processado.');
          return;
        }
        if (connection !== 'close') return;

        socket = null;
        unregisterEvents?.();
        unregisterEvents = null;
        const code = Boom
          ? new Boom(lastDisconnect?.error)?.output?.statusCode
          : lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason?.connectionReplaced) {
          logger.error('[Tico Sentinela] Sessão substituída noutro dispositivo/processo. Reconexão suspensa.');
          return;
        }
        if (code === DisconnectReason?.loggedOut) {
          logger.error('[Tico Sentinela] Sessão encerrada pelo WhatsApp. Limpando apenas as credenciais da Sentinela.');
          try {
            await clearMongoAuthState({ namespace: SENTINELA_AUTH_NAMESPACE });
          } catch (error) {
            logger.error('[Tico Sentinela] Falha ao limpar a sessão própria:', error?.message || error);
            scheduleReconnect();
            return;
          }
          reconnectAttempt = 0;
          scheduleReconnect(1_000);
          return;
        }
        logger.warn('[Tico Sentinela] Conexão encerrada; motivo=' + (lastDisconnect?.error?.message || 'desconhecido'));
        scheduleReconnect();
      };

      nextSocket.ev.on('creds.update', onCredsUpdate);
      nextSocket.ev.on('messages.upsert', onMessagesUpsert);
      nextSocket.ev.on('messages.update', onMessagesUpdate);
      nextSocket.ev.on('connection.update', onConnectionUpdate);
      unregisterEvents = () => {
        nextSocket.ev.off?.('creds.update', onCredsUpdate);
        nextSocket.ev.off?.('messages.upsert', onMessagesUpsert);
        nextSocket.ev.off?.('messages.update', onMessagesUpdate);
        nextSocket.ev.off?.('connection.update', onConnectionUpdate);
      };
      logger.log('[Tico Sentinela] Socket iniciado (Baileys ' + version.join('.') + '; fonte=' + source + ').');
      return true;
    } catch (error) {
      logger.error('[Tico Sentinela] Falha ao iniciar a sessão:', error?.message || error);
      scheduleReconnect();
      return false;
    } finally {
      connecting = false;
    }
  }

  async function stop() {
    if (disposed) return false;
    disposed = true;
    generation += 1;
    if (reconnectTimer) {
      clearTimeoutFn(reconnectTimer);
      reconnectTimer = null;
    }
    unregisterEvents?.();
    unregisterEvents = null;
    const activeSocket = socket;
    socket = null;
    try { activeSocket?.end?.(new Error('Encerramento do Tico Sentinela.')); } catch (error) {
      logger.warn('[Tico Sentinela] Falha ao fechar o socket:', error?.message || error);
    }
    return true;
  }

  return Object.freeze({
    start,
    stop,
    getSocket: () => socket,
    isRunning: () => Boolean(socket) && !disposed,
    getStatus: () => ({
      connected: Boolean(socket?.user),
      connecting,
      reconnectScheduled: Boolean(reconnectTimer),
      reconnectAttempt,
      disposed,
    }),
  });
}

module.exports = {
  SENTINELA_AUTH_NAMESPACE,
  BASE_RECONNECT_DELAY_MS,
  MAX_RECONNECT_DELAY_MS,
  createTicoSentinelaRuntime,
};
