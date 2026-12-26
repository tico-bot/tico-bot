'use strict';

const mongoose = require('mongoose');
const { initAuthCreds, proto, BufferJSON } = require('@whiskeysockets/baileys');
const { getSecondaryInstanceId } = require('./config/tico-runtime-instance');

function resolveAuthNamespace(env = process.env) {
  if (String(env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() !== 'secondary') return '';
  return getSecondaryInstanceId(env) + ':';
}

const AUTH_NAMESPACE = resolveAuthNamespace();

function getAuthStorageId(id, instanceId = null) {
  const namespace = instanceId
    ? getSecondaryInstanceId({ TICO_INSTANCE_ID: instanceId }) + ':'
    : AUTH_NAMESPACE;
  return namespace + String(id || '');
}

function normalizeAuthNamespace(namespace) {
  const value = namespace == null ? AUTH_NAMESPACE : String(namespace);
  if (value && !/^[a-z0-9][a-z0-9:_-]{0,100}$/i.test(value)) {
    throw new TypeError('Namespace de autenticação inválido.');
  }
  return value;
}

function isAuthStorageIdInNamespace(storageId, namespace) {
  const id = String(storageId || '');
  const prefix = normalizeAuthNamespace(namespace);
  // Os registos antigos do número principal não têm prefixo. Os demais
  // números usam namespaces explícitos, separados por dois-pontos.
  return prefix ? id.startsWith(prefix) : !/^[^:]+:/.test(id);
}

function buildAuthNamespaceFilter(namespace) {
  const prefix = normalizeAuthNamespace(namespace);
  return prefix
    ? { _id: { $regex: new RegExp('^' + escapeRegex(prefix)) } }
    : { _id: { $not: /^[^:]+:/ } };
}

function escapeRegex(value) {
  const escapable = '\\^$.*+?()[]{}|';
  return Array.from(String(value || ''), character =>
    escapable.includes(character) ? '\\' + character : character
  ).join('');
}

// ─── Schema: dados de autenticação (creds + chaves) ──────────────────────────

const authSchema = new mongoose.Schema({
  _id:  { type: String, required: true },
  data: { type: String, required: true }, // JSON string
}, { timestamps: true });

const AuthData = mongoose.models.AuthData || mongoose.model('AuthData', authSchema);

// ─── Lock de sessão ──────────────────────────────────────────────────────────
// O lock agora é UNICO e vive em utils/instanceLock.js (quem inicia o bot
// já o adquire em bot.js → main()). Antes havia um segundo lock aqui, com
// heartbeat próprio, que podia divergir do primeiro. `releaseLock` continua
// exportado por compatibilidade.
const { releaseLock, assertLockOwnership } = require('./utils/instanceLock');

// ─── Cache em memória das chaves Signal ──────────────────────────────────────
// Só UM processo (o dono do lock) escreve estas chaves, então um cache
// write-through é seguro e evita uma ida ao Mongo para cada decrypt/encrypt.
// Guardamos o JSON (string) e fazemos parse na leitura, assim o Baileys/libsignal
// nunca recebe uma referência compartilhada que possa ser mutada por fora.
const CACHE_MAX = 20_000;
const keyCache  = new Map(); // id -> json string

function cacheSet(id, json) {
  if (keyCache.has(id)) keyCache.delete(id); // reinsere no fim (LRU simples)
  keyCache.set(id, json);
  if (keyCache.size > CACHE_MAX) {
    const remover = Math.ceil(CACHE_MAX * 0.1);
    let i = 0;
    for (const k of keyCache.keys()) {
      keyCache.delete(k);
      if (++i >= remover) break;
    }
  }
}

const stats = { sessoesCuradas: 0, cacheHits: 0, cacheMiss: 0 };
let authWriteQueue = Promise.resolve();

function enqueueAuthWrite(operation) {
  const pending = authWriteQueue.then(operation, operation);
  // Uma falha não envenena a fila: a próxima gravação poderá tentar novamente.
  authWriteQueue = pending.catch(() => {});
  return pending;
}

function parseAuthData(id, json) {
  try {
    return JSON.parse(json, BufferJSON.reviver);
  } catch (error) {
    const wrapped = new Error(`Registo de autenticação inválido no MongoDB: ${id}.`);
    wrapped.cause = error;
    throw wrapped;
  }
}


function assertAuthStateConsistency(creds, storedRecords) {
  if (creds) return true;
  if (storedRecords > 0) {
    throw new Error(
      'Estado de autenticação incompleto: há chaves Signal no MongoDB, mas o registo "creds" está ausente. ' +
      'A sessão foi preservada e o bot não criará credenciais novas automaticamente.'
    );
  }
  return false;
}

async function withAuthRetry(operation, label) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await assertLockOwnership();
      return await operation();
    } catch (error) {
      lastError = error;
      if (/lock.*perdido|não possui o lock/i.test(String(error?.message || '')) || attempt === 2) {
        break;
      }
      console.warn(`[AuthState] Falha temporária ao ${label} (tentativa ${attempt + 1}/3): ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

// ─── useMongoAuthState ────────────────────────────────────────────────────────

async function useMongoAuthState({ onStorageError, namespace: namespaceOption } = {}) {
  // O socket nunca deve iniciar sem confirmar que este processo é o único
  // proprietário do estado criptográfico partilhado.
  await assertLockOwnership();

  const authNamespace = normalizeAuthNamespace(namespaceOption);
  const storageIdFor = id => authNamespace + String(id || '');

  function reportStorageError(error, operation) {
    try { onStorageError?.(error, operation); } catch {}
  }

  async function readJson(id) {
    const storageId = storageIdFor(id);
    const cached = keyCache.get(storageId);
    if (cached !== undefined) { stats.cacheHits++; return cached; }
    stats.cacheMiss++;
    const doc = await AuthData.findById(storageId).lean();
    if (!doc) return null;
    cacheSet(storageId, doc.data);
    return doc.data;
  }

  async function readData(id) {
    const json = await readJson(id);
    if (json == null) return null;
    return parseAuthData(storageIdFor(id), json);
  }

  async function writeData(id, data) {
    const json = JSON.stringify(data, BufferJSON.replacer);
    const storageId = storageIdFor(id);
    try {
      return await enqueueAuthWrite(async () => {
        await withAuthRetry(
          () => AuthData.findByIdAndUpdate(storageId, { data: json }, { upsert: true }),
          `guardar ${storageId}`
        );
        cacheSet(storageId, json);
        return json;
      });
    } catch (error) {
      keyCache.delete(storageId);
      reportStorageError(error, `guardar ${storageId}`);
      throw error;
    }
  }

  let creds = await readData('creds');
  if (!creds) {
    const authRecordsFilter = buildAuthNamespaceFilter(authNamespace);
    const storedRecords = await AuthData.countDocuments(authRecordsFilter);
    assertAuthStateConsistency(creds, storedRecords);
    creds = initAuthCreds();
    // Persiste o estado inicial antes de o socket começar a negociar chaves.
    await writeData('creds', creds);
  }

  return {
    state: {
      creds,
      keys: {
        async get(type, ids) {
          try {
            await authWriteQueue;
            return await withAuthRetry(async () => {
              const result = {};
              await Promise.all(ids.map(async (id) => {
                let val = await readData(`${type}-${id}`);
                if (type === 'app-state-sync-key' && val) {
                  val = proto.Message.AppStateSyncKeyData.fromObject(val);
                }
                result[id] = val;
              }));
              return result;
            }, `ler chaves ${type}`);
          } catch (error) {
            reportStorageError(error, `ler chaves ${type}`);
            throw error;
          }
        },
        // O Baileys 7.2 usa listIds para eliminar todos os segredos de mensagens
        // associados a uma conversa quando o histórico é limpo ou apagado.
        async *listIds(type) {
          const prefix = `${authNamespace}${type}-`;
          let cursor;
          try {
            await authWriteQueue;
            await assertLockOwnership();
            cursor = AuthData.find({
              _id: { $gte: prefix, $lt: prefix + String.fromCharCode(0xffff) },
            }).select({ _id: 1 }).lean().cursor();

            for await (const doc of cursor) {
              const recordId = String(doc?._id || '');
              if (recordId.startsWith(prefix)) yield recordId.slice(prefix.length);
            }
          } catch (error) {
            reportStorageError(error, `listar chaves ${type}`);
            throw error;
          } finally {
            if (cursor) await cursor.close().catch(() => {});
          }
        },
        async set(data) {
          const ops     = [];
          const depois  = []; // atualizações de cache aplicadas só se o Mongo aceitar

          for (const [type, ids] of Object.entries(data)) {
            for (const [id, val] of Object.entries(ids)) {
              const docId = storageIdFor(`${type}-${id}`);
              if (val != null) {
                const json = JSON.stringify(val, BufferJSON.replacer);
                ops.push({ updateOne: { filter: { _id: docId }, update: { $set: { data: json } }, upsert: true } });
                depois.push(() => cacheSet(docId, json));
              } else {
                ops.push({ deleteOne: { filter: { _id: docId } } });
                depois.push(() => keyCache.delete(docId));
              }
            }
          }

          if (!ops.length) return;

          try {
            await enqueueAuthWrite(async () => {
              try {
                // ordered mantém a ordem e o retry repete operações idempotentes.
                await withAuthRetry(
                  () => AuthData.bulkWrite(ops, { ordered: true }),
                  'guardar chaves Signal'
                );
                depois.forEach(fn => fn());
              } catch (error) {
                for (const [type, ids] of Object.entries(data)) {
                  for (const id of Object.keys(ids)) keyCache.delete(storageIdFor(`${type}-${id}`));
                }
                throw error;
              }
            });
          } catch (error) {
            reportStorageError(error, 'guardar chaves Signal');
            throw error;
          }
        },
      },
    },
    saveCreds: () => writeData('creds', creds),
  };
}

async function clearMongoAuthState({ namespace: namespaceOption } = {}) {
  // Cada número só pode limpar o próprio namespace. O número principal mantém
  // as chaves legadas sem prefixo; isso impede que seu logout apague a Sentinela.
  const authNamespace = normalizeAuthNamespace(namespaceOption);
  await enqueueAuthWrite(async () => {
    const filter = buildAuthNamespaceFilter(authNamespace);
    await withAuthRetry(() => AuthData.deleteMany(filter), 'limpar credenciais');
    for (const key of [...keyCache.keys()]) {
      if (isAuthStorageIdInNamespace(key, authNamespace)) keyCache.delete(key);
    }
  });
  console.log('🧹 Credenciais da sessão do WhatsApp limpas com sucesso no MongoDB.');
}

/**
 * Apaga as sessões Signal (session-<user>.<device> / session-<user>_1.<device>)
 * de UM contato. Usado para auto-corrigir "Over 2000 messages into the future":
 * a sessão salva ficou defasada em relação ao remetente; sem ela o Baileys
 * pede retry e o remetente renegocia uma sessão nova automaticamente.
 * Também limpa o cache em memória, senão a sessão velha continuaria sendo usada.
 */
async function removeSessionsForUser(user) {
  const clean = String(user || '').split('@')[0].split(':')[0].replace(/[^0-9A-Za-z]/g, '');
  if (!clean) return 0;

  const prefixo = getAuthStorageId(`session-${clean}`);

  try {
    const n = await enqueueAuthWrite(async () => {
      const res = await withAuthRetry(
        () => AuthData.deleteMany({ _id: { $regex: new RegExp('^' + escapeRegex(prefixo) + '[._]') } }),
        `remover sessões de ${clean}`
      );
      for (const k of Array.from(keyCache.keys())) {
        if (k.startsWith(prefixo) && /^[._]/.test(k.slice(prefixo.length))) keyCache.delete(k);
      }
      return res.deletedCount || 0;
    });
    if (n > 0) stats.sessoesCuradas++;
    return n;
  } catch (err) {
    console.error('⚠️ Erro ao remover sessões do contato:', err.message);
    return 0;
  }
}

function getAuthStats() {
  return { ...stats, cacheSize: keyCache.size };
}

module.exports = {
  useMongoAuthState,
  clearMongoAuthState,
  releaseLock,
  removeSessionsForUser,
  getAuthStats,
  _parseAuthData: parseAuthData,
  _assertAuthStateConsistency: assertAuthStateConsistency,
  _resolveAuthNamespace: resolveAuthNamespace,
  _getAuthStorageId: getAuthStorageId,
  _normalizeAuthNamespace: normalizeAuthNamespace,
  _buildAuthNamespaceFilter: buildAuthNamespaceFilter,
  _isAuthStorageIdInNamespace: isAuthStorageIdInNamespace,
};
