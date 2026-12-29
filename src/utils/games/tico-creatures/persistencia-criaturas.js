'use strict';
const { obterTecnicasDaEspecie } = require('../../../config/tico-creatures/tecnicas');
const { lerDocumento } = require('./contexto');
const {temperamentoPorId}=require('../../../config/tico-creatures/desenvolvimento');
function criarMaterializadorCriaturas({ CreatureModel, session = null }) {
  const read = query => lerDocumento(session ? query.session(session) : query);
  async function garantir(filtro, dados) {
    const existente = await read(CreatureModel.findOne(filtro));
    if (existente) return existente;
    const tecnicas = obterTecnicasDaEspecie(dados.speciesId).map(t => t.moveId);
    const payload = {...dados, temperamentId:temperamentoPorId(dados.creatureId), learnedTechniqueIds:tecnicas,equippedTechniqueIds:tecnicas};
    try { return session ? (await CreatureModel.create([payload],{session}))[0] : await CreatureModel.create(payload); }
    catch(error) {
      if(error?.code !== 11000) throw error;
      const concorrente = await read(CreatureModel.findOne(filtro));
      if(concorrente) return concorrente;
      throw error;
    }
  }
  return { garantir };
}
module.exports={criarMaterializadorCriaturas};
