'use strict';

const identidadePadrao = require('./identidade');

function criarContextoAdocao({ familiaService, identidade = identidadePadrao } = {}) {
  if (!familiaService || typeof familiaService.resolverCasalAtual !== 'function') {
    throw new TypeError('ContextoAdocao precisa do FamiliaService.');
  }
  if (!identidade ||
      typeof identidade.normalizarListaJids !== 'function' ||
      typeof identidade.resolverIdentidadesRemetente !== 'function' ||
      typeof identidade.resolverIdentidadesJid !== 'function' ||
      typeof identidade.identidadesSeSobrepoem !== 'function') {
    throw new TypeError('ContextoAdocao precisa do adapter Tico Identity.');
  }

  function obterContextoGrupo(grupoContext) {
    if (!grupoContext || typeof grupoContext.estaNoGrupo !== 'function') {
      const erro = new Error('A confirmação da adoção exige a metadata actual dos participantes do grupo.');
      erro.code = 'CONTEXTO_GRUPO_OBRIGATORIO';
      throw erro;
    }
    return grupoContext;
  }

  async function resolverAliases(jid) {
    const inicial = identidade.normalizarListaJids([jid]);
    if (!inicial.length) return [];
    try {
      const expandidas = await identidade.resolverIdentidadesJid(inicial);
      return [...new Set([...inicial, ...identidade.normalizarListaJids(expandidas)])];
    } catch {
      return inicial;
    }
  }

  async function obterContextoCasal({
    idGrupo,
    msg,
    relacionamentos,
    grupoContext,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      const erro = new Error('A adoção deve ser processada dentro de um grupo.');
      erro.code = 'GRUPO_INVALIDO';
      throw erro;
    }

    const contextoGrupo = obterContextoGrupo(grupoContext);
    const contexto = await familiaService.resolverCasalAtual({
      idGrupo,
      msg,
      relacionamentos,
    });
    if (!contexto?.casalAtual) return { status: 'relacionamento_necessario' };

    const casal = contexto.casalAtual;
    const identidadesAtor = identidade.normalizarListaJids(
      contexto.identidadesParticipante || []
    );
    const [aliasesA, aliasesB] = await Promise.all([
      resolverAliases(casal.jidA),
      resolverAliases(casal.jidB),
    ]);
    if (!aliasesA.length || !aliasesB.length ||
        identidade.identidadesSeSobrepoem(aliasesA, aliasesB)) {
      return { status: 'participantes_invalidos' };
    }

    const casalResolvido = {
      ...casal,
      identidadesA: [...new Set([
        ...identidade.normalizarListaJids(casal.identidadesA),
        ...aliasesA,
      ])].sort(),
      identidadesB: [...new Set([
        ...identidade.normalizarListaJids(casal.identidadesB),
        ...aliasesB,
      ])].sort(),
    };
    const atorEhA = identidade.identidadesSeSobrepoem(
      identidadesAtor,
      casalResolvido.identidadesA
    );
    const atorEhB = identidade.identidadesSeSobrepoem(
      identidadesAtor,
      casalResolvido.identidadesB
    );
    if (atorEhA === atorEhB) return { status: 'participante_nao_autorizado' };

    const [responsavelANoGrupo, responsavelBNoGrupo] = await Promise.all([
      contextoGrupo.estaNoGrupo(casal.jidA),
      contextoGrupo.estaNoGrupo(casal.jidB),
    ]);
    if (!responsavelANoGrupo || !responsavelBNoGrupo) {
      return { status: 'responsaveis_fora_grupo' };
    }

    const representanteA = casalResolvido.identidadesA[0];
    const representanteB = casalResolvido.identidadesB[0];

    return {
      idGrupo,
      grupoContext: contextoGrupo,
      casal: casalResolvido,
      identidadesAtor,
      ator: atorEhA ? 'A' : 'B',
      idAtor: atorEhA ? casal.jidA : casal.jidB,
      idParceiro: atorEhA ? casal.jidB : casal.jidA,
      identidadesAtorCasal: atorEhA ? casalResolvido.identidadesA : casalResolvido.identidadesB,
      identidadesParceiroCasal: atorEhA ? casalResolvido.identidadesB : casalResolvido.identidadesA,
      chaveCasal: [representanteA, representanteB].sort().join('|'),
    };
  }

  async function verificarPedidoPertenceAoCasal(pedido, casal) {
    const [idsSolicitante, idsParceiro] = await Promise.all([
      resolverAliases(pedido.solicitanteId),
      resolverAliases(pedido.parceiroId),
    ]);
    const naOrdem = identidade.identidadesSeSobrepoem(idsSolicitante, casal.identidadesA) &&
      identidade.identidadesSeSobrepoem(idsParceiro, casal.identidadesB);
    const invertido = identidade.identidadesSeSobrepoem(idsSolicitante, casal.identidadesB) &&
      identidade.identidadesSeSobrepoem(idsParceiro, casal.identidadesA);
    return naOrdem || invertido;
  }

  function identificarPapelNoPedido(pedido, contexto) {
    const atorEhSolicitante = identidade.identidadesSeSobrepoem(
      contexto.identidadesAtor,
      [pedido.solicitanteId]
    );
    const atorEhParceiro = identidade.identidadesSeSobrepoem(
      contexto.identidadesAtor,
      [pedido.parceiroId]
    );
    if (atorEhSolicitante === atorEhParceiro) return null;
    return atorEhSolicitante ? 'solicitante' : 'convidado';
  }

  return Object.freeze({
    obterContextoGrupo,
    resolverAliases,
    obterContextoCasal,
    verificarPedidoPertenceAoCasal,
    identificarPapelNoPedido,
  });
}

module.exports = {
  criarContextoAdocao,
};
