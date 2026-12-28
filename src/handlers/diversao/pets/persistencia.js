'use strict';

const path          = require('path');
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { getCarteira } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { atualizarNecessidades, gerarPetId } = require('../../../utils/petNeeds');

// Cache com TTL de 5 minutos para evitar dados velhos presos em memória
const PET_CACHE_TTL_MS = 5 * 60 * 1000;

const MAX_PETS_EM_CACHE = 2000;
const petCache = {
  _store: new Map(),

  get(userId) {
    const entry = this._store.get(userId);
    if (!entry) return null;
    if (Date.now() - entry.ts > PET_CACHE_TTL_MS) {
      this._store.delete(userId);
      return null;
    }
    return entry.data;
  },

  set(userId, pet) {
    this._store.delete(userId);
    if (this._store.size >= MAX_PETS_EM_CACHE) {
      this._store.delete(this._store.keys().next().value);
    }
    this._store.set(userId, { data: pet, ts: Date.now() });
  },

  delete(userId) {
    this._store.delete(userId);
  },

  has(userId) {
    return this.get(userId) !== null;
  },
};

function petParaObjeto(pet) {
  if (!pet) return null;
  return typeof pet.toObject === 'function' ? pet.toObject() : { ...pet };
}

function mesmaIdentidadePet(a, b) {
  if (!a || !b) return false;
  if (a.petId && b.petId) return a.petId === b.petId;
  return a.type === b.type && a.name === b.name && String(a.capturedAt || '') === String(b.capturedAt || '');
}

/**
 * Persiste os campos de pets sem depender de a carteira ser um documento Mongoose.
 * getCarteira() pode devolver um objeto lean quando existe apenas um registo PN/LID.
 */
async function persistirCarteiraPets(carteira) {
  if (!carteira?._id) {
    throw new Error('Não foi possível salvar os pets: carteira sem identificador.');
  }

  const resultado = await CarteiraGrupo.updateOne(
    { _id: carteira._id },
    { $set: { pet: carteira.pet ?? null, pets: Array.from(carteira.pets || []) } }
  );

  if (resultado?.matchedCount === 0) {
    throw new Error('Não foi possível salvar os pets: carteira não encontrada.');
  }

  return carteira;
}

async function obterCarteiraComColecao(userId, idGrupo) {
  const carteira = await getCarteira(userId, idGrupo);
  if (!carteira) return null;

  let alterada = false;
  const colecao = Array.from(carteira.pets || []).map(petParaObjeto).filter(p => p?.name);
  let ativo = petParaObjeto(carteira.pet);

  // Associa registros legados sem petId antes de gerar IDs novos, para não duplicar
  // o mesmo personagem que já exista tanto no campo ativo quanto na coleção.
  if (ativo?.name && !ativo.petId) {
    const correspondente = colecao.find(p =>
      p.type === ativo.type &&
      p.name === ativo.name &&
      String(p.capturedAt || '') === String(ativo.capturedAt || '')
    );
    ativo.petId = correspondente?.petId || gerarPetId();
    if (correspondente && !correspondente.petId) correspondente.petId = ativo.petId;
    alterada = true;
  }

  for (let i = 0; i < colecao.length; i++) {
    let pet = colecao[i];
    if (!pet.petId) { pet = { ...pet, petId: gerarPetId() }; alterada = true; }
    const atualizado = atualizarNecessidades(pet);
    if (JSON.stringify(atualizado) !== JSON.stringify(pet)) alterada = true;
    colecao[i] = atualizado;
  }

  if (ativo?.name) {
    const atualizado = atualizarNecessidades(ativo);
    if (JSON.stringify(atualizado) !== JSON.stringify(ativo)) alterada = true;
    ativo = atualizado;
    const indice = colecao.findIndex(p => mesmaIdentidadePet(p, ativo));
    if (indice >= 0) colecao[indice] = ativo;
    else { colecao.push(ativo); alterada = true; }
  } else if (colecao.length) {
    ativo = colecao[0];
    alterada = true;
  }

  if (alterada) {
    carteira.pets = colecao;
    carteira.pet = ativo || null;
    await persistirCarteiraPets(carteira);
  }
  return carteira;
}

async function getPet(userId, idGrupo) {
  const cacheKey = `${userId}:${idGrupo}`;
  const cached = petCache.get(cacheKey);
  if (cached) return cached;

  const carteira = await obterCarteiraComColecao(userId, idGrupo);
  const pet = petParaObjeto(carteira?.pet);
  if (!pet?.name) return null;

  const atualizado = { ...pet, petId: pet.petId || gerarPetId() };
  petCache.set(cacheKey, atualizado);
  return atualizado;
}

function invalidarCachePet(userId, idGrupo) {
  petCache.delete(`${userId}:${idGrupo}`);
}

async function savePet(userId, idGrupo, pet, { activate = true } = {}) {
  const cacheKey = `${userId}:${idGrupo}`;
  const petSalvo = { ...pet, petId: pet.petId || gerarPetId() };
  const carteira = await getCarteira(userId, idGrupo);
  if (!carteira) throw new Error('Carteira do grupo não encontrada.');

  const colecao = Array.from(carteira.pets || []).map(petParaObjeto).filter(p => p?.name);
  const indice = colecao.findIndex(p => mesmaIdentidadePet(p, petSalvo));
  if (indice >= 0) colecao[indice] = petSalvo;
  else colecao.push(petSalvo);

  const ativoAtual = petParaObjeto(carteira.pet);
  carteira.pets = colecao;
  const atualizarAtivo = activate || (ativoAtual && mesmaIdentidadePet(ativoAtual, petSalvo));
  if (atualizarAtivo) carteira.pet = petSalvo;
  try {
    await persistirCarteiraPets(carteira);
  } catch (error) {
    // O objeto em memória pode ter sido editado pelo comando antes da gravação.
    petCache.delete(cacheKey);
    throw error;
  }
  if (atualizarAtivo) petCache.set(cacheKey, petSalvo);
  return petSalvo;
}

/** Adiciona um personagem à coleção sem substituir o ativo, salvo quando não houver um. */
async function addPetToCollection(userId, idGrupo, pet, { activateIfEmpty = true } = {}) {
  const petSalvo = { ...pet, petId: pet.petId || gerarPetId() };
  const carteira = await getCarteira(userId, idGrupo);
  if (!carteira) throw new Error('Carteira do grupo não encontrada.');
  const colecao = Array.from(carteira.pets || []).map(petParaObjeto).filter(p => p?.name);
  const indice = colecao.findIndex(p => mesmaIdentidadePet(p, petSalvo));
  if (indice >= 0) colecao[indice] = petSalvo;
  else colecao.push(petSalvo);
  carteira.pets = colecao;
  if (activateIfEmpty && !carteira.pet?.name) carteira.pet = petSalvo;
  await persistirCarteiraPets(carteira);
  if (carteira.pet?.petId === petSalvo.petId) petCache.set(`${userId}:${idGrupo}`, petSalvo);
  return petSalvo;
}

/** Remove um personagem transferido/abandonado e ativa o próximo da coleção, se existir. */
async function removerPetDaColecao(userId, idGrupo, pet) {
  const carteira = await getCarteira(userId, idGrupo);
  if (!carteira) throw new Error('Carteira do grupo não encontrada.');
  const colecao = Array.from(carteira.pets || []).map(petParaObjeto).filter(p => p?.name && !mesmaIdentidadePet(p, pet));
  const ativo = petParaObjeto(carteira.pet);
  carteira.pets = colecao;
  if (ativo && mesmaIdentidadePet(ativo, pet)) carteira.pet = colecao[0] || null;
  await persistirCarteiraPets(carteira);
  petCache.delete(`${userId}:${idGrupo}`);
  return carteira.pet;
}

async function getPetCollection(userId, idGrupo) {
  const carteira = await obterCarteiraComColecao(userId, idGrupo);
  return Array.from(carteira?.pets || []).map(petParaObjeto).filter(p => p?.name);
}

async function clearPet(userId, idGrupo) {
  petCache.delete(`${userId}:${idGrupo}`);
  const carteira = await getCarteira(userId, idGrupo);
  if (!carteira) return;
  carteira.pet = null;
  await persistirCarteiraPets(carteira);
}

module.exports = {
  petCache,
  petParaObjeto,
  mesmaIdentidadePet,
  persistirCarteiraPets,
  getPet,
  invalidarCachePet,
  savePet,
  addPetToCollection,
  getPetCollection,
};
