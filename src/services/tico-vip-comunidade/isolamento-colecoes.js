'use strict';

const { getSecondaryInstanceId } = require('../../config/tico-runtime-instance');

const appliedInstances = new WeakMap();

/**
 * Mantém um único banco secundário compartilhado, mas separa as coleções
 * operacionais de cada processo WhatsApp. Deve ser chamado antes de qualquer
 * módulo registrar modelos Mongoose.
 */
function aplicarIsolamentoColecoes({
  mongoose,
  role = process.env.TICO_INSTANCE_ROLE || 'primary',
  instanceId = process.env.TICO_INSTANCE_ID,
} = {}) {
  if (!mongoose || typeof mongoose.model !== 'function') {
    throw new TypeError('Informe uma instância Mongoose válida.');
  }

  if (String(role).trim().toLowerCase() !== 'secondary') {
    return Object.freeze({ enabled: false, prefix: '' });
  }

  const normalizedInstanceId = getSecondaryInstanceId({
    TICO_INSTANCE_ID: instanceId,
  });
  const existing = appliedInstances.get(mongoose);
  if (existing) {
    if (existing.instanceId !== normalizedInstanceId) {
      throw new Error('A instância Mongoose já está isolada para outro número secundário.');
    }
    return existing.result;
  }

  const registeredModels = Object.keys(mongoose.models || {});
  if (registeredModels.length) {
    throw new Error(
      'O isolamento de coleções precisa ser configurado antes do registro dos modelos Mongoose.'
    );
  }

  const pluralize = typeof mongoose.pluralize === 'function'
    ? mongoose.pluralize()
    : null;
  if (typeof pluralize !== 'function') {
    throw new Error('Não foi possível obter a regra de pluralização de coleções do Mongoose.');
  }

  const prefix = normalizedInstanceId + '__';
  const originalModel = mongoose.model.bind(mongoose);

  mongoose.model = function modelComColecaoIsolada(name, schema, collection, options) {
    if (!schema) {
      return originalModel(name, schema, collection, options);
    }

    const baseCollection = String(
      collection || schema.options?.collection || pluralize(name)
    ).trim();
    if (!baseCollection) {
      throw new Error('Não foi possível determinar a coleção do modelo ' + name + '.');
    }

    const scopedCollection = baseCollection.startsWith(prefix)
      ? baseCollection
      : prefix + baseCollection;

    return originalModel(name, schema, scopedCollection, options);
  };

  const result = Object.freeze({
    enabled: true,
    instanceId: normalizedInstanceId,
    prefix,
  });
  appliedInstances.set(mongoose, { instanceId: normalizedInstanceId, result });
  return result;
}

module.exports = { aplicarIsolamentoColecoes };
