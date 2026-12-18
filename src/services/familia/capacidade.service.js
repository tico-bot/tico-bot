'use strict';

const identidadePadrao = require('./identidade');

// O Runtime mantém um único processo proprietário do socket WhatsApp.
// Esta fila em memória serializa nascimentos e adopções por núcleo dentro
// dessa instância. Se o bot passar a aceitar escrita em múltiplos processos,
// esta fronteira deverá migrar para uma reserva distribuída no MongoDB.
const filasPorNucleo = new Map();

function criarErro(codigo, mensagem) {
  const erro = new Error(mensagem);
  erro.code = codigo;
  return erro;
}

function criarCapacidadeService(dependencias = {}) {
  const identidade = dependencias.identidade || identidadePadrao;

  if (!identidade ||
      typeof identidade.normalizarListaJids !== 'function' ||
      typeof identidade.identidadesSeSobrepoem !== 'function') {
    throw new TypeError('CapacidadeFamiliaService precisa do adapter Tico Identity.');
  }

  // Os arrays recebidos já devem estar expandidos pelo Tico Identity no serviço
  // chamador. A trava não faz consultas PN/LID adicionais nem duplica a resolução.
  function resolverAliases(valores) {
    return [...new Set(identidade.normalizarListaJids(valores))].sort();
  }

  async function resolverChaveNucleo({ idGrupo, identidadesA, identidadesB } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw criarErro('GRUPO_INVALIDO', 'A capacidade familiar exige um idGrupo válido.');
    }

    const aliasesA = resolverAliases(identidadesA);
    const aliasesB = resolverAliases(identidadesB);
    if (!aliasesA.length || !aliasesB.length) {
      throw criarErro('PARTICIPANTES_INVALIDOS', 'Os dois responsáveis precisam ser identificados.');
    }
    if (identidade.identidadesSeSobrepoem(aliasesA, aliasesB)) {
      throw criarErro('PAR_FAMILIAR_INVALIDO', 'Os dois responsáveis foram resolvidos para a mesma identidade.');
    }

    const representanteA = aliasesA[0];
    const representanteB = aliasesB[0];
    const chave = idGrupo + '|' + [representanteA, representanteB].sort().join('|');

    return {
      chave,
      idGrupo,
      identidadesA: aliasesA,
      identidadesB: aliasesB,
    };
  }

  async function executarComNucleo({
    idGrupo,
    identidadesA,
    identidadesB,
    operacao,
  } = {}) {
    if (typeof operacao !== 'function') {
      throw new TypeError('A operação protegida por capacidade familiar precisa ser uma função.');
    }

    const nucleo = await resolverChaveNucleo({
      idGrupo,
      identidadesA,
      identidadesB,
    });
    const anterior = filasPorNucleo.get(nucleo.chave) || Promise.resolve();

    let liberar;
    const sinalizador = new Promise(resolve => {
      liberar = resolve;
    });
    const fila = anterior.catch(() => {}).then(() => sinalizador);
    filasPorNucleo.set(nucleo.chave, fila);

    await anterior.catch(() => {});
    try {
      return await operacao(Object.freeze(nucleo));
    } finally {
      liberar();
      if (filasPorNucleo.get(nucleo.chave) === fila) {
        filasPorNucleo.delete(nucleo.chave);
      }
    }
  }

  return Object.freeze({
    resolverChaveNucleo,
    executarComNucleo,
  });
}

const servicoPadrao = criarCapacidadeService();

module.exports = {
  criarCapacidadeService,
  ...servicoPadrao,
};
