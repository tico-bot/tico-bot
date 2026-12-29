'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { criarServicoKit } = require('./kit-captura');
const {executarTransacao}=require('./transacao');
const catalogo = require('../../../config/tico-creatures/catalogo');
const { normalizarGroupId, normalizarContexto, lerDocumento } = require('./contexto');
const Creature = require('../../../models/games/tico-creatures/Creature');
const CreatureEncounter = require('../../../models/games/tico-creatures/CreatureEncounter');
const { criarPersistenciaEncontros } = require('./persistencia-encontros');

const {
  MAX_TENTATIVAS,
  INSTRUMENTOS, HABITAT_ESPECIAL, INTERVALO_EVENTO_MS,
  DURACAO_ENCONTRO_MS,
  INTERVALO_SPAWN_MS,
  DURACAO_RESERVA_MS,
  PESOS_RARIDADE,
  CHANCES_BASE,
  HABITATS_REGULARES,
  calcularChanceCaptura,
  numeroAleatorio,
  selecionarEspecieParaHabitat,
  proximoHabitat,
} = require('./regras-encontros');

function normalizarGrupo(groupId) {
  const grupo = normalizarGroupId(groupId);
  if (!grupo) throw new TypeError('É necessário informar um grupo válido.');
  return grupo;
}

function criarSistemaEncontros({
  EncounterModel = CreatureEncounter,
  CreatureModel = Creature,
  agora = () => new Date(),
  random = Math.random,
  uuid = crypto.randomUUID,
  isEnabled = () => true,
  kit = criarServicoKit({ agora, isEnabled }),
  startSession = () => mongoose.startSession(),
  session = null,
} = {}) {
  const updateOptions = { returnDocument: "after", runValidators: true, ...(session ? { session } : {}) };
  function obterAgora() {
    const valor = agora();
    const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
    if (!Number.isFinite(data.getTime())) throw new TypeError('Relógio inválido.');
    return data;
  }

  const {
    encontrarAtivo,
    encontrarPorId,
    encontrarPorPedido,
    encontrarEventoRecente,
    encontrarUltimo,
    expirarEncontro,
    libertarReservaExpirada,
    garantirCriaturaCapturada,
  } = criarPersistenciaEncontros({ EncounterModel, CreatureModel, lerDocumento, session });

  async function consultarEncontro(groupId) {
    const grupo = normalizarGrupo(groupId);
    if ((await isEnabled(grupo)) !== true) return null;
    const agoraData = obterAgora();
    let encontro = await encontrarAtivo(grupo);
    if (!encontro) {
      const ultimo = await encontrarUltimo(grupo);
      if (ultimo?.status === 'CAPTURED') await garantirCriaturaCapturada(ultimo);
      return null;
    }

    encontro = await expirarEncontro(encontro, agoraData);
    if (!encontro) {
      const ultimo = await encontrarUltimo(grupo);
      if (ultimo?.status === 'CAPTURED') await garantirCriaturaCapturada(ultimo);
      return null;
    }
    encontro = await libertarReservaExpirada(encontro, agoraData);
    return encontro || await encontrarAtivo(grupo);
  }

  async function criarEncontro(groupId, { habitatId = null, source = "MANUAL" } = {}) {
    const grupo = normalizarGrupo(groupId);
    if ((await isEnabled(grupo)) !== true) return { status: 'FEATURE_DISABLED' };
    const agoraData = obterAgora();

    let ativo = await encontrarAtivo(grupo);
    if (ativo) {
      ativo = await expirarEncontro(ativo, agoraData);
      if (ativo) return { status: 'ACTIVE_EXISTS', encounter: ativo };
    }

    const ultimo = await encontrarUltimo(grupo);
    if (ultimo?.status === 'CAPTURED') await garantirCriaturaCapturada(ultimo);
    const ultimaCriacao = ultimo?.encounteredAt || ultimo?.createdAt;
    if (ultimaCriacao && agoraData.getTime() - new Date(ultimaCriacao).getTime() < INTERVALO_SPAWN_MS) {
      const restanteMs = INTERVALO_SPAWN_MS - (agoraData.getTime() - new Date(ultimaCriacao).getTime());
      return { status: 'COOLDOWN', remainingMs: Math.max(0, restanteMs), encounter: null };
    }

    if (!['MANUAL','AUTO','EVENT'].includes(source)) return {status:'INVALID_HABITAT'};
    const habitat = habitatId || proximoHabitat(ultimo?.habitatId).habitatId;
    if (!catalogo.HABITATS.some(h => h.habitatId === habitat) || (habitat === HABITAT_ESPECIAL) !== (source === 'EVENT')) return { status: 'INVALID_HABITAT' };
    if (source === 'EVENT' && await encontrarEventoRecente(grupo, habitat, new Date(agoraData.getTime()-INTERVALO_EVENTO_MS))) return {status:'EVENT_COOLDOWN'};
    const especie = selecionarEspecieParaHabitat(habitat, random, { especial: source === 'EVENT' });
    const encounterId = uuid();
    const dados = {
      encounterId,
      groupId: grupo,
      habitatId: habitat,
      source,
      speciesId: especie.speciesId,
      status: 'ACTIVE',
      activeSlot: true,
      encounteredAt: agoraData,
      expiresAt: new Date(agoraData.getTime() + DURACAO_ENCONTRO_MS),
      attemptCount: 0,
      attemptedOwnerKeys: [],
      attempts: [],
    };

    try {
      const encounter = await EncounterModel.create(dados);
      return { status: 'CREATED', encounter };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const concorrente = await encontrarAtivo(grupo);
      if (concorrente) return { status: 'ACTIVE_EXISTS', encounter: concorrente };
      throw error;
    }
  }

  async function sintonizar({ encounterId, groupId, ownerKey, requestId, instrument = 'NONE' }) {
    const grupo = normalizarGrupo(groupId);
    if ((await isEnabled(grupo)) !== true) return { status: 'FEATURE_DISABLED' };
    const { ownerKey: owner } = normalizarContexto(ownerKey, grupo);
    const idEncontro = String(encounterId || '').trim();
    const pedido = String(requestId || '').trim().slice(0, 128);
    if (!idEncontro || !pedido) throw new TypeError('O encontro e a mensagem de origem são obrigatórios.');
    if (!Object.hasOwn(INSTRUMENTOS, instrument)) return { status: 'INSTRUMENT_UNAVAILABLE' };
    if (instrument !== 'NONE' && !session) {
      // O mesmo motor é executado dentro da transação de inventário. Nada é
      // debitado em Mongo standalone, e a sintonia livre continua disponível.
      try {
        return await executarTransacao(async txn=>{
          const executor = criarSistemaEncontros({ EncounterModel, CreatureModel, agora, random, uuid, isEnabled, kit, startSession, session: txn });
          return executor.sintonizar({ encounterId: idEncontro, groupId: grupo, ownerKey: owner, requestId: pedido, instrument });
        },startSession);
      } catch(error) {
        if (error?.code === 'NO_CAPTURE_ITEM') return {status:'INSUFFICIENT_ITEM'};
        if (error?.code === 'CAPTURE_ABORTED') return {status:'RESERVATION_LOST'};
        if (error?.code==='TRANSACTION_UNAVAILABLE') return {status:'INSTRUMENT_UNAVAILABLE'};
        throw error;
      }
    }

    const agoraData = obterAgora();
    // Recibo único no grupo: uma mensagem antiga não pode capturar um encontro novo.
    let encontro = await encontrarPorPedido(grupo,pedido) || await encontrarPorId(idEncontro, grupo);
    if (!encontro) return { status: 'NOT_FOUND' };

    const tentativaAnterior = (encontro.attempts || []).find(item => item.requestId === pedido);
    if (tentativaAnterior) {
      if (tentativaAnterior.ownerKey !== owner) return { status: 'REQUEST_CONFLICT' };
      let creature = null;
      if (tentativaAnterior.result === 'SUCCESS' && encontro.status === 'CAPTURED') {
        try { creature = await garantirCriaturaCapturada(encontro); }
        catch (error) { if(session) throw error; return { status: 'CAPTURED_PENDING', encounter: encontro, error }; }
      }
      return {
        status: 'REPLAYED',
        encounter: encontro,
        attempt: tentativaAnterior,
        creature,
      };
    }

    if (encontro.status === 'CAPTURED') {
      let creature = null;
      try {
        creature = await garantirCriaturaCapturada(encontro);
      } catch (error) {
        return { status: 'CAPTURED_PENDING', encounter: encontro, error };
      }
      return { status: 'ALREADY_CAPTURED', encounter: encontro, creature };
    }
    if (encontro.status === 'ESCAPED') return { status: 'ESCAPED', encounter: encontro };
    if (encontro.status === 'EXPIRED' || new Date(encontro.expiresAt).getTime() <= agoraData.getTime()) {
      await expirarEncontro(encontro, agoraData);
      return { status: 'EXPIRED', encounter: encontro };
    }
    if ((encontro.attemptedOwnerKeys || []).includes(owner)) {
      return { status: 'ALREADY_TRIED', encounter: encontro };
    }
    if (Number(encontro.attemptCount) >= MAX_TENTATIVAS) {
      return { status: 'ATTEMPT_LIMIT', encounter: encontro };
    }

    if (
      encontro.status === 'RESERVED' &&
      new Date(encontro.reservationUntil || 0).getTime() > agoraData.getTime()
    ) {
      return {
        status: encontro.reservedBy === owner ? 'RESERVED_BY_YOU' : 'RESERVED',
        encounter: encontro,
      };
    }

    const especie = catalogo.obterEspeciePorId(encontro.speciesId);
    if (!especie) throw new Error('A espécie do encontro desapareceu do catálogo.');
    const chance = calcularChanceCaptura(especie, instrument);
    const roll = Math.floor(numeroAleatorio(random) * 100) + 1;
    const reservationToken = uuid();
    const reservationUntil = new Date(agoraData.getTime() + DURACAO_RESERVA_MS);

    const reservada = await EncounterModel.findOneAndUpdate(
      {
        encounterId: idEncontro,
        groupId: grupo,
        activeSlot: true,
        status: { $in: ['ACTIVE', 'RESERVED'] },
        expiresAt: { $gt: agoraData },
        attemptCount: { $lt: MAX_TENTATIVAS },
        attemptedOwnerKeys: { $ne: owner },
        $or: [
          { status: 'ACTIVE' },
          { status: 'RESERVED', reservationUntil: { $lte: agoraData } },
        ],
      },
      {
        $set: {
          status: 'RESERVED',
          reservedBy: owner,
          reservationToken,
          reservationRequestId: pedido,
          reservationUntil,
          reservedChance: chance,
          reservedRoll: roll,
        },
      },
      updateOptions
    );

    if (!reservada) {
      const estadoAtual = await encontrarPorId(idEncontro, grupo);
      if (!estadoAtual) return { status: 'NOT_FOUND' };
      if (estadoAtual.status === 'RESERVED') {
        return {
          status: estadoAtual.reservedBy === owner ? 'RESERVED_BY_YOU' : 'RESERVED',
          encounter: estadoAtual,
        };
      }
      if (estadoAtual.status === 'CAPTURED') {
        try {
          const creature = await garantirCriaturaCapturada(estadoAtual);
          return { status: 'ALREADY_CAPTURED', encounter: estadoAtual, creature };
        } catch (error) {
          return { status: 'CAPTURED_PENDING', encounter: estadoAtual, error };
        }
      }
      if (estadoAtual.status === 'ESCAPED') return { status: 'ESCAPED', encounter: estadoAtual };
      if (estadoAtual.status === 'EXPIRED') return { status: 'EXPIRED', encounter: estadoAtual };
      if ((estadoAtual.attemptedOwnerKeys || []).includes(owner)) {
        return { status: 'ALREADY_TRIED', encounter: estadoAtual };
      }
      return { status: 'UNAVAILABLE', encounter: estadoAtual };
    }

    if (instrument !== 'NONE' && !await kit.consumir({ownerKey:owner,groupId:grupo}, instrument, session)) {
      const error = new Error('Esfera insuficiente');
      error.code = 'NO_CAPTURE_ITEM';
      throw error;
    }
    const sucesso = Number(reservada.reservedRoll) <= Number(reservada.reservedChance);
    const criaturaId = sucesso ? uuid() : null;
    const tentativa = {
      attemptId: uuid(),
      requestId: pedido,
      ownerKey: owner,
      instrument,
      chance: Number(reservada.reservedChance),
      roll: Number(reservada.reservedRoll),
      result: sucesso ? 'SUCCESS' : 'FAILED',
      creatureId: criaturaId,
      attemptedAt: agoraData,
    };
    const contagemSeguinte = Number(reservada.attemptCount || 0) + 1;
    const escapou = !sucesso && contagemSeguinte >= MAX_TENTATIVAS;
    const atualizacao = {
      $set: {
        status: sucesso ? 'CAPTURED' : escapou ? 'ESCAPED' : 'ACTIVE',
        activeSlot: sucesso || escapou ? false : true,
        ...(sucesso ? {
          capturedBy: owner,
          capturedCreatureId: criaturaId,
          capturedAt: agoraData,
        } : {}),
        ...(escapou ? { escapedAt: agoraData } : {}),
      },
      $inc: { attemptCount: 1 },
      $push: { attempts: tentativa },
      $addToSet: { attemptedOwnerKeys: owner },
      $unset: {
        reservedBy: 1,
        reservationToken: 1,
        reservationRequestId: 1,
        reservationUntil: 1,
        reservedChance: 1,
        reservedRoll: 1,
      },
    };

    const finalizado = await EncounterModel.findOneAndUpdate(
      {
        encounterId: idEncontro,
        groupId: grupo,
        status: 'RESERVED',
        reservationToken,
        reservationUntil: { $gt: obterAgora() },
        expiresAt: { $gt: obterAgora() },
      },
      atualizacao,
      updateOptions
    );

    if (!finalizado) {
      if(session){const e=Error('Reserva perdida');e.code='CAPTURE_ABORTED';throw e;}
      return { status: 'RESERVATION_LOST', encounter: await encontrarPorId(idEncontro, grupo) };
    }

    if (!sucesso) {
      return {
        status: escapou ? 'ESCAPED' : 'FAILED',
        encounter: finalizado,
        attempt: tentativa,
        attemptsRemaining: Math.max(0, MAX_TENTATIVAS - contagemSeguinte),
      };
    }

    try {
      const creature = await garantirCriaturaCapturada(finalizado);
      return { status: 'CAPTURED', encounter: finalizado, attempt: tentativa, creature };
    } catch (error) {
      if(session) throw error;
      return { status: 'CAPTURED_PENDING', encounter: finalizado, attempt: tentativa, error };
    }
  }

  return {
    criarEncontro,
    consultarEncontro,
    sintonizar,
    garantirCriaturaCapturada,
  };
}

module.exports = {
  MAX_TENTATIVAS,
  DURACAO_ENCONTRO_MS,
  INTERVALO_SPAWN_MS,
  DURACAO_RESERVA_MS,
  PESOS_RARIDADE,
  CHANCES_BASE,
  HABITATS_REGULARES,
  calcularChanceCaptura,
  selecionarEspecieParaHabitat,
  proximoHabitat,
  criarSistemaEncontros,
};
