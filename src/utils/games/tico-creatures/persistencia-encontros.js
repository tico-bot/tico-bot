'use strict';

const { criarMaterializadorCriaturas } = require('./persistencia-criaturas');

function criarPersistenciaEncontros({ EncounterModel, CreatureModel, lerDocumento, session = null }) {
  const read = query => lerDocumento(session ? query.session(session) : query);
  const options = { returnDocument: 'after', runValidators: true, ...(session ? {session} : {}) };
  async function encontrarPorPedido(groupId, requestId) {
    return read(EncounterModel.findOne({ groupId, 'attempts.requestId': requestId }));
  }
  async function encontrarEventoRecente(groupId, habitatId, desde) {
    return read(EncounterModel.findOne({ groupId, habitatId, encounteredAt: { $gte: desde } }));
  }
  async function encontrarAtivo(groupId) {
    return read(EncounterModel.findOne({ groupId, activeSlot: true }));
  }

  async function encontrarPorId(encounterId, groupId) {
    return read(EncounterModel.findOne({ encounterId, groupId }));
  }

  async function encontrarUltimo(groupId) {
    const consulta = EncounterModel.findOne({ groupId });
    if (consulta && typeof consulta.sort === 'function') {
      consulta.sort({ createdAt: -1, _id: -1 });
    }
    return read(consulta);
  }

  async function expirarEncontro(encontro, agoraData) {
    if (!encontro || new Date(encontro.expiresAt).getTime() > agoraData.getTime()) {
      return encontro;
    }

    await EncounterModel.findOneAndUpdate(
      {
        encounterId: encontro.encounterId,
        groupId: encontro.groupId,
        activeSlot: true,
        expiresAt: { $lte: agoraData },
      },
      {
        $set: { status: 'EXPIRED', activeSlot: false, expiredAt: agoraData },
        $unset: {
          reservedBy: 1,
          reservationToken: 1,
          reservationRequestId: 1,
          reservationUntil: 1,
          reservedChance: 1,
          reservedRoll: 1,
        },
      },
      options
    );
    return null;
  }

  async function libertarReservaExpirada(encontro, agoraData) {
    if (
      encontro?.status !== 'RESERVED' ||
      !encontro.reservationUntil ||
      new Date(encontro.reservationUntil).getTime() > agoraData.getTime()
    ) return encontro;

    return EncounterModel.findOneAndUpdate(
      {
        encounterId: encontro.encounterId,
        groupId: encontro.groupId,
        status: 'RESERVED',
        reservationUntil: { $lte: agoraData },
        expiresAt: { $gt: agoraData },
      },
      {
        $set: { status: 'ACTIVE' },
        $unset: {
          reservedBy: 1,
          reservationToken: 1,
          reservationRequestId: 1,
          reservationUntil: 1,
          reservedChance: 1,
          reservedRoll: 1,
        },
      },
      options
    );
  }

  const materializador = criarMaterializadorCriaturas({CreatureModel,session});
  async function garantirCriaturaCapturada(encontro) {
    return materializador.garantir({encounterId:encontro.encounterId},{
      creatureId:encontro.capturedCreatureId, encounterId:encontro.encounterId,
      speciesId:encontro.speciesId, ownerKey:encontro.capturedBy, groupId:encontro.groupId,
      acquisitionMethod:'CAPTURE', capturedAt:encontro.capturedAt, habitatId:encontro.habitatId,
    });
  }

  return {
    encontrarPorPedido,
    encontrarEventoRecente,
    encontrarAtivo,
    encontrarPorId,
    encontrarUltimo,
    expirarEncontro,
    libertarReservaExpirada,
    garantirCriaturaCapturada,
  };
}

module.exports = { criarPersistenciaEncontros };
