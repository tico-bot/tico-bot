'use strict';

const { normalizarJidUsuario } = require('../../identity');
const Creature = require('../../../models/games/tico-creatures/Creature');
const CreatureCollection = require('../../../models/games/tico-creatures/CreatureCollection');
const {
  obterTecnicaPorId,
  obterTecnicasDaEspecie,
} = require('../../../config/tico-creatures/tecnicas');

const MAX_TENTATIVAS_CAS = 12;
const MAX_MEMBROS_EQUIPA = 3;

function normalizarContexto(ownerKey, groupId) {
  const owner = normalizarJidUsuario(ownerKey);
  const grupo = typeof groupId === 'string' ? groupId.trim().toLowerCase() : '';
  if (!owner || !grupo.endsWith('@g.us')) {
    throw new TypeError('É necessário informar um explorador e um grupo válidos.');
  }
  return { ownerKey: owner, groupId: grupo };
}

function lerDocumento(consulta) {
  return consulta && typeof consulta.lean === 'function' ? consulta.lean() : consulta;
}

function filtroRevisao(revisao) {
  return revisao === 0 ? { $in: [0, null] } : revisao;
}

function calcularEspacosTecnica(level) {
  const nivel = Number.isSafeInteger(Number(level)) ? Number(level) : 1;
  if (nivel >= 40) return 4;
  if (nivel >= 25) return 3;
  return 2;
}

function criarServicoEquipaTecnicas({
  CreatureModel = Creature,
  CollectionModel = CreatureCollection,
  isEnabled = () => true,
} = {}) {
  async function obterCriatura(contexto, creatureId) {
    return lerDocumento(CreatureModel.findOne({
      creatureId: String(creatureId || '').trim(),
      ownerKey: contexto.ownerKey,
      groupId: contexto.groupId,
    }));
  }

  async function obterColecao(contexto) {
    return lerDocumento(CollectionModel.findOne(contexto));
  }

  async function garantirColecao(contexto) {
    let colecao = await obterColecao(contexto);
    if (colecao) return colecao;
    try {
      return await CollectionModel.create(contexto);
    } catch (error) {
      if (error?.code !== 11000) throw error;
      colecao = await obterColecao(contexto);
      if (colecao) return colecao;
      throw error;
    }
  }

  async function alterarColecao(contexto, preparar) {
    for (let tentativa = 0; tentativa < MAX_TENTATIVAS_CAS; tentativa++) {
      const colecao = await garantirColecao(contexto);
      const alteracao = preparar(colecao);
      if (alteracao.status) {
        return { status: alteracao.status, collection: colecao };
      }

      const revisao = Number.isSafeInteger(colecao.revision) ? colecao.revision : 0;
      const atualizada = await lerDocumento(CollectionModel.findOneAndUpdate(
        {
          ...contexto,
          revision: filtroRevisao(revisao),
        },
        {
          $set: alteracao.set,
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ));

      if (atualizada) return { status: alteracao.resultado, collection: atualizada };
    }
    return { status: 'CONFLICT_RETRY' };
  }

  async function consultarEquipe({ ownerKey, groupId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    const collection = await obterColecao(contexto);
    const ids = Array.isArray(collection?.teamCreatureIds) ? collection.teamCreatureIds : [];
    if (!ids.length) {
      return {
        status: 'OK',
        collection: collection || null,
        companionCreatureId: collection?.companionCreatureId || null,
        team: [],
      };
    }

    const criaturas = await lerDocumento(CreatureModel.find({
      ...contexto,
      creatureId: { $in: ids },
    }));
    const porId = new Map((Array.isArray(criaturas) ? criaturas : [])
      .map(criatura => [criatura.creatureId, criatura]));

    return {
      status: 'OK',
      collection,
      companionCreatureId: collection?.companionCreatureId || null,
      team: ids.map(id => porId.get(id)).filter(Boolean),
    };
  }

  async function adicionarCriatura({ ownerKey, groupId, creatureId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const id = String(creatureId || '').trim();
    if (!id) throw new TypeError('É necessário indicar a criatura.');
    if (!await obterCriatura(contexto, id)) return { status: 'CREATURE_NOT_FOUND' };

    return alterarColecao(contexto, collection => {
      const team = [...(collection.teamCreatureIds || [])];
      if (team.includes(id)) return { status: 'ALREADY_IN_TEAM' };
      if (team.length >= MAX_MEMBROS_EQUIPA) return { status: 'TEAM_FULL' };
      team.push(id);
      return {
        resultado: 'ADDED',
        set: { teamCreatureIds: team },
      };
    });
  }

  async function removerCriatura({ ownerKey, groupId, creatureId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const id = String(creatureId || '').trim();
    if (!id) throw new TypeError('É necessário indicar a criatura.');

    return alterarColecao(contexto, collection => {
      const team = [...(collection.teamCreatureIds || [])];
      if (!team.includes(id)) return { status: 'NOT_IN_TEAM' };
      const companion = collection.companionCreatureId === id
        ? null
        : collection.companionCreatureId || null;
      return {
        resultado: 'REMOVED',
        set: {
          teamCreatureIds: team.filter(item => item !== id),
          companionCreatureId: companion,
        },
      };
    });
  }

  async function definirCompanheiro({ ownerKey, groupId, creatureId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const id = String(creatureId || '').trim();
    if (!id) throw new TypeError('É necessário indicar a criatura.');

    return alterarColecao(contexto, collection => {
      const team = collection.teamCreatureIds || [];
      if (!team.includes(id)) return { status: 'NOT_IN_TEAM' };
      if (collection.companionCreatureId === id) return { status: 'ALREADY_COMPANION' };
      return {
        resultado: 'COMPANION_SET',
        set: { companionCreatureId: id },
      };
    });
  }

  function consultarTecnicas({ ownerKey, groupId, creatureId }) {
    return obterCriatura(normalizarContexto(ownerKey, groupId), creatureId)
      .then(criatura => {
        if (!criatura) return { status: 'CREATURE_NOT_FOUND' };
        const learned = new Set(criatura.learnedTechniqueIds || []);
        const equipped = new Set(criatura.equippedTechniqueIds || []);
        const tecnicas = obterTecnicasDaEspecie(criatura.speciesId)
          .filter(tecnica => learned.has(tecnica.moveId))
          .map(tecnica => ({
            ...tecnica,
            equipped: equipped.has(tecnica.moveId),
          }));
        return {
          status: 'OK',
          creature: criatura,
          tecnicas,
          slots: calcularEspacosTecnica(criatura.level),
          equippedCount: equipped.size,
        };
      });
  }

  async function alterarTecnica({ ownerKey, groupId, creatureId, techniqueId, action }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const id = String(creatureId || '').trim();
    const moveId = String(techniqueId || '').trim();
    if (!id || !moveId) throw new TypeError('É necessário indicar a criatura e a técnica.');
    const tecnica = obterTecnicaPorId(moveId);
    if (!tecnica) return { status: 'TECHNIQUE_NOT_FOUND' };

    for (let tentativa = 0; tentativa < MAX_TENTATIVAS_CAS; tentativa++) {
      const criatura = await obterCriatura(contexto, id);
      if (!criatura) return { status: 'CREATURE_NOT_FOUND' };

      if (tecnica.speciesId && tecnica.speciesId !== criatura.speciesId) {
        return { status: 'SPECIES_NOT_COMPATIBLE' };
      }

      const learned = [...(criatura.learnedTechniqueIds || [])];
      if (!learned.includes(moveId)) return { status: 'NOT_LEARNED' };
      const equipped = [...(criatura.equippedTechniqueIds || [])];
      const jaEquipada = equipped.includes(moveId);

      if (action === 'EQUIP' && jaEquipada) return { status: 'ALREADY_EQUIPPED' };
      if (action === 'UNEQUIP' && !jaEquipada) return { status: 'NOT_EQUIPPED' };

      const next = action === 'EQUIP'
        ? [...equipped, moveId]
        : equipped.filter(item => item !== moveId);
      if (action === 'EQUIP' && next.length > calcularEspacosTecnica(criatura.level)) {
        return {
          status: 'SLOT_LIMIT',
          slots: calcularEspacosTecnica(criatura.level),
        };
      }

      const xp = Number(criatura.xp) || 0;
      const revision = Number.isSafeInteger(criatura.progressionRevision)
        ? criatura.progressionRevision
        : 0;
      const atualizada = await lerDocumento(CreatureModel.findOneAndUpdate(
        {
          creatureId: id,
          ownerKey: contexto.ownerKey,
          groupId: contexto.groupId,
          xp,
          progressionRevision: filtroRevisao(revision),
        },
        {
          $set: { equippedTechniqueIds: next },
          $inc: { progressionRevision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ));

      if (atualizada) {
        return {
          status: action === 'EQUIP' ? 'EQUIPPED' : 'UNEQUIPPED',
          creature: atualizada,
          equippedTechniqueIds: next,
        };
      }
    }

    return { status: 'CONFLICT_RETRY' };
  }

  function equiparTecnica(args) {
    return alterarTecnica({ ...args, action: 'EQUIP' });
  }

  function desequiparTecnica(args) {
    return alterarTecnica({ ...args, action: 'UNEQUIP' });
  }

  return {
    consultarEquipe,
    adicionarCriatura,
    removerCriatura,
    definirCompanheiro,
    consultarTecnicas,
    equiparTecnica,
    desequiparTecnica,
  };
}

module.exports = {
  MAX_MEMBROS_EQUIPA,
  calcularEspacosTecnica,
  criarServicoEquipaTecnicas,
};
