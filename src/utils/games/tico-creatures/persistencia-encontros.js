'use strict';

const { obterTecnicasDaEspecie } = require('../../../config/tico-creatures/tecnicas');

function criarPersistenciaEncontros({ EncounterModel, CreatureModel, lerDocumento }) {
  async function encontrarAtivo(groupId) {
    return lerDocumento(EncounterModel.findOne({ groupId, activeSlot: true }));
  }

  async function encontrarPorId(encounterId, groupId) {
    return lerDocumento(EncounterModel.findOne({ encounterId, groupId }));
  }

  async function encontrarUltimo(groupId) {
    const consulta = EncounterModel.findOne({ groupId });
    if (consulta && typeof consulta.sort === 'function') {
      consulta.sort({ createdAt: -1, _id: -1 });
    }
    return lerDocumento(consulta);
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
      { returnDocument: 'after', runValidators: true }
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
      { returnDocument: 'after', runValidators: true }
    );
  }

  async function garantirCriaturaCapturada(encontro) {
    const filtro = { encounterId: encontro.encounterId };
    const existente = await lerDocumento(CreatureModel.findOne(filtro));
    if (existente) return existente;

    const tecnicasIniciais = obterTecnicasDaEspecie(encontro.speciesId)
      .map(tecnica => tecnica.moveId);
    const novaCriatura = {
      creatureId: encontro.capturedCreatureId,
      encounterId: encontro.encounterId,
      speciesId: encontro.speciesId,
      ownerKey: encontro.capturedBy,
      groupId: encontro.groupId,
      acquisitionMethod: 'CAPTURE',
      capturedAt: encontro.capturedAt,
      habitatId: encontro.habitatId,
      learnedTechniqueIds: tecnicasIniciais,
      equippedTechniqueIds: tecnicasIniciais,
    };

    try {
      return await CreatureModel.create(novaCriatura);
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const concorrente = await lerDocumento(CreatureModel.findOne(filtro));
      if (concorrente) return concorrente;
      throw error;
    }
  }

  return {
    encontrarAtivo,
    encontrarPorId,
    encontrarUltimo,
    expirarEncontro,
    libertarReservaExpirada,
    garantirCriaturaCapturada,
  };
}

module.exports = { criarPersistenciaEncontros };
