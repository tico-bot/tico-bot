'use strict';

const { lerDocumento, normalizarContexto } = require('./contexto');

const Creature = require('../../../models/games/tico-creatures/Creature');
const CreatureCollection = require('../../../models/games/tico-creatures/CreatureCollection');
const { obterEspeciePorId } = require('../../../config/tico-creatures/catalogo');
const {atributosBaseCriatura}=require('../../../config/tico-creatures/desenvolvimento');
const { prepararTecnicasDeCombate } = require('../../../config/tico-creatures/combate');
const { calcularAtributosDesenvolvidos } = require('./progressao');

function criarFabricaSnapshots({
  CreatureModel = Creature,
  CollectionModel = CreatureCollection,
} = {}) {
  async function prepararEquipe({ ownerKey, groupId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    ({ ownerKey, groupId } = contexto);
    const colecao = await lerDocumento(CollectionModel.findOne(contexto));
    const ids = Array.isArray(colecao?.teamCreatureIds) ? colecao.teamCreatureIds : [];
    if (!ids.length) return { status: 'TEAM_EMPTY' };
    if (ids.length > 3 || new Set(ids).size !== ids.length) return { status: 'TEAM_INVALID' };

    const documentos = await lerDocumento(CreatureModel.find({
      ownerKey,
      groupId,
      creatureId: { $in: ids },
    }));
    const porId = new Map((Array.isArray(documentos) ? documentos : [])
      .map(criatura => [criatura.creatureId, criatura]));

    const equipe = [];
    for (const creatureId of ids) {
      const criatura = porId.get(creatureId);
      if (!criatura) return { status: 'CREATURE_MISSING', creatureId };
      const especie = obterEspeciePorId(criatura.speciesId);
      if (!especie) return { status: 'SPECIES_INVALID', creatureId };
      const learned = new Set(criatura.learnedTechniqueIds || []);
      const equippedIds = criatura.equippedTechniqueIds || [];
      const idsCombate = equippedIds.length === 0 && learned.size === 0
        ? ['tc_impacto_basico']
        : equippedIds;
      const invalidas = equippedIds.filter(id => !learned.has(id));
      if (invalidas.length) return { status: 'TECHNIQUE_NOT_LEARNED', creatureId };

      const tecnicas = prepararTecnicasDeCombate(idsCombate);
      if (tecnicas.length !== idsCombate.length || !tecnicas.length) {
        return { status: 'TECHNIQUE_UNSUPPORTED', creatureId };
      }

      let stats;
      try {
        stats = calcularAtributosDesenvolvidos(
          atributosBaseCriatura(criatura),
          criatura.allocatedStats || {},
          Number(criatura.level) || 1
        );
      } catch {
        return { status: 'STATS_INVALID', creatureId };
      }

      equipe.push({
        creatureId,
        speciesId: criatura.speciesId,
        nickname: criatura.nickname || null,
        level: Number(criatura.level) || 1,
        affinity: especie.affinity,
        stats,
        maxVigor: stats.vigor,
        vigor: stats.vigor,
        defeated: false,
        effects: [],
        techniques: tecnicas.map(tecnica => ({
          ...tecnica,
          cooldownRemaining: 0,
        })),
      });
    }

    return { status: 'OK', team: equipe, collectionRevision: colecao?.revision || 0 };
  }

  return { prepararEquipe };
}

module.exports = { criarFabricaSnapshots };
