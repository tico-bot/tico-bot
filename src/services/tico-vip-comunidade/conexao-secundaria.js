'use strict';

const mongoosePadrao = require('mongoose');

const OPCOES_CONEXAO_PADRAO = Object.freeze({
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 10_000,
});

function extrairNomeBanco(uri) {
  if (typeof uri !== 'string' || !uri.trim()) return null;
  try {
    const parsed = new URL(uri.trim());
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) return null;
    const rawName = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    return rawName ? decodeURIComponent(rawName) : null;
  } catch {
    return null;
  }
}

function resolverConfiguracaoMongoSecundario({
  env = process.env,
  primaryConnection = mongoosePadrao.connection,
} = {}) {
  const uriSecundaria = String(env.TICO_SECONDARY_MONGO_URI || '').trim();
  if (!uriSecundaria) {
    throw new Error('Defina TICO_SECONDARY_MONGO_URI para habilitar o banco dos números secundários.');
  }

  const uriPrincipal = String(
    env.MONGO_URI ||
    env.MONGODB_URI ||
    'mongodb://127.0.0.1:27017/piroquinhas'
  ).trim();

  const nomeBancoSecundario = extrairNomeBanco(uriSecundaria);
  const nomeBancoPrincipal = primaryConnection?.name || extrairNomeBanco(uriPrincipal);

  if (!nomeBancoSecundario) {
    throw new Error('A URI secundária precisa indicar explicitamente o nome do banco MongoDB.');
  }
  if (!nomeBancoPrincipal) {
    throw new Error('Não foi possível identificar o banco MongoDB do número principal.');
  }
  if (nomeBancoSecundario === nomeBancoPrincipal) {
    throw new Error('O banco secundário deve ser diferente do banco atual do número principal.');
  }

  return {
    uri: uriSecundaria,
    databaseName: nomeBancoSecundario,
    primaryDatabaseName: nomeBancoPrincipal,
  };
}

/**
 * Cria um gerenciador de conexão única para todos os números secundários
 * deste processo. A conexão principal nunca é reutilizada ou reconfigurada.
 */
function createSecondaryDatabaseManager({
  mongoose = mongoosePadrao,
  env = process.env,
  primaryConnection = mongoose.connection,
  connectionOptions = {},
} = {}) {
  let connection = null;
  let connectionPromise = null;
  let databaseName = null;

  async function connect() {
    const config = resolverConfiguracaoMongoSecundario({ env, primaryConnection });

    if (connectionPromise) {
      if (databaseName !== config.databaseName) {
        throw new Error('Já existe uma conexão secundária em andamento para outro banco.');
      }
      return connectionPromise;
    }

    if (connection && connection.readyState === 1) {
      if (databaseName !== config.databaseName) {
        throw new Error('A conexão secundária já está vinculada a outro banco.');
      }
      return connection;
    }

    if (connection && typeof connection.close === 'function') {
      await connection.close().catch(() => {});
    }
    connection = null;
    databaseName = config.databaseName;

    if (!mongoose || typeof mongoose.createConnection !== 'function') {
      databaseName = null;
      throw new TypeError('A instância Mongoose não permite criar uma conexão secundária.');
    }

    const candidate = mongoose.createConnection(config.uri, {
      ...OPCOES_CONEXAO_PADRAO,
      ...connectionOptions,
    });
    connection = candidate;

    connectionPromise = Promise.resolve()
      .then(() => {
        if (candidate && typeof candidate.asPromise === 'function') {
          return candidate.asPromise();
        }
        if (candidate?.readyState === 1) return candidate;
        throw new Error('A conexão MongoDB secundária não oferece confirmação de conexão.');
      })
      .then(() => candidate)
      .catch(async error => {
        if (typeof candidate?.close === 'function') {
          await candidate.close().catch(() => {});
        }
        if (connection === candidate) {
          connection = null;
          databaseName = null;
        }
        throw error;
      })
      .finally(() => {
        connectionPromise = null;
      });

    return connectionPromise;
  }

  async function close() {
    if (connectionPromise) {
      await connectionPromise.catch(() => {});
    }
    const current = connection;
    connection = null;
    databaseName = null;
    if (current && typeof current.close === 'function') {
      await current.close();
    }
  }

  function getStatus() {
    return {
      configured: Boolean(String(env.TICO_SECONDARY_MONGO_URI || '').trim()),
      connected: Boolean(connection && connection.readyState === 1),
      databaseName,
      readyState: connection?.readyState ?? 0,
    };
  }

  return {
    connect,
    close,
    getStatus,
  };
}

const managerPadrao = createSecondaryDatabaseManager();

module.exports = {
  OPCOES_CONEXAO_PADRAO,
  extrairNomeBanco,
  resolverConfiguracaoMongoSecundario,
  createSecondaryDatabaseManager,
  connectSecondaryDatabase: (...args) => managerPadrao.connect(...args),
  closeSecondaryDatabase: (...args) => managerPadrao.close(...args),
  getSecondaryDatabaseStatus: (...args) => managerPadrao.getStatus(...args),
};
