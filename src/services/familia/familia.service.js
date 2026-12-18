'use strict';

const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');
const identidadePadrao = require('./identidade');

function criarFamiliaService(dependencias = {}) {
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const identidade = dependencias.identidade || identidadePadrao;
  const findRelByJid = dependencias.findRelByJid;

  if (!filhoRepository ||
      typeof filhoRepository.listarPorResponsavel !== 'function' ||
      typeof filhoRepository.listarPorCasal !== 'function' ||
      typeof filhoRepository.listarPorPessoaAdotada !== 'function') {
    throw new TypeError('FamiliaService precisa de um FilhoRepository válido.');
  }

  if (!identidade ||
      typeof identidade.resolverIdentidadesRemetente !== 'function' ||
      typeof identidade.resolverIdentidadesJid !== 'function' ||
      typeof identidade.identidadesSeSobrepoem !== 'function' ||
      typeof identidade.normalizarListaJids !== 'function') {
    throw new TypeError('FamiliaService precisa do adapter central de identidade.');
  }

  // O lookup de relacionamento é injectado: o domínio não importa handlers
  // nem cria um segundo Map/fonte de verdade para relacionamentos.
  if (typeof findRelByJid !== 'function') {
    throw new TypeError('FamiliaService precisa receber findRelByJid do subsistema de relacionamentos.');
  }

  function adicionarFilho(mapa, filho) {
    if (!filho) return;
    const id = filho?._id?.toString?.();
    const chave = id || [
      filho.idGrupo,
      filho.jidA,
      filho.jidB,
      filho.adocaoSolicitacaoId || '',
      filho.nome || '',
      filho.nascidoEm ? new Date(filho.nascidoEm).getTime() : '',
    ].join('|');
    if (chave && !mapa.has(chave)) mapa.set(chave, filho);
  }

  function primeiroJid(valores) {
    return identidade.normalizarListaJids(valores)[0] || null;
  }

  async function resolverAliasesDaPessoa(jid, cacheIdentidades) {
    const principal = primeiroJid([jid]);
    if (!principal) return [];

    if (!cacheIdentidades.has(principal)) {
      const tarefa = Promise.resolve()
        .then(() => identidade.resolverIdentidadesJid([principal]))
        .then(valores => {
          const normalizados = identidade.normalizarListaJids(valores);
          return [...new Set([principal, ...normalizados])].sort();
        })
        .catch(() => [principal]);
      cacheIdentidades.set(principal, tarefa);
    }

    return cacheIdentidades.get(principal);
  }

  async function resolverParNucleo(identidadesA, identidadesB, cacheIdentidades) {
    const jidA = primeiroJid(identidadesA);
    const jidB = primeiroJid(identidadesB);
    if (!jidA || !jidB) return null;

    const [aliasesA, aliasesB] = await Promise.all([
      resolverAliasesDaPessoa(jidA, cacheIdentidades),
      resolverAliasesDaPessoa(jidB, cacheIdentidades),
    ]);

    // Nunca formar um casal se os dois lados resolverem para a mesma pessoa.
    if (!aliasesA.length || !aliasesB.length ||
        identidade.identidadesSeSobrepoem(aliasesA, aliasesB)) {
      return null;
    }

    const representanteA = aliasesA[0];
    const representanteB = aliasesB[0];
    const chave = [representanteA, representanteB].sort().join('|');
    return {
      chave,
      jidA,
      jidB,
      identidadesA: aliasesA,
      identidadesB: aliasesB,
    };
  }

  async function adicionarNucleo(
    nucleos,
    identidadesA,
    identidadesB,
    tipo,
    cacheIdentidades
  ) {
    const par = await resolverParNucleo(
      identidadesA,
      identidadesB,
      cacheIdentidades
    );
    if (!par) return null;

    let nucleo = nucleos.get(par.chave);
    if (!nucleo) {
      nucleo = {
        chave: par.chave,
        jidA: par.jidA,
        jidB: par.jidB,
        identidadesA: par.identidadesA,
        identidadesB: par.identidadesB,
        relacionamentoAtual: false,
        familiaAdotiva: false,
        possuiFilhos: false,
      };
      nucleos.set(par.chave, nucleo);
    }

    if (tipo === 'atual') nucleo.relacionamentoAtual = true;
    if (tipo === 'adotivo') nucleo.familiaAdotiva = true;
    if (tipo === 'responsaveis' || tipo === 'adotivo') nucleo.possuiFilhos = true;
    return nucleo;
  }

  async function resolverRelacionamentoAtual({
    idGrupo,
    identidadesParticipante,
    relacionamentos,
  }) {
    const [jidPrincipal, ...aliases] = identidadesParticipante;
    if (!jidPrincipal) return null;

    const encontrado = await findRelByJid(
      idGrupo,
      jidPrincipal,
      relacionamentos,
      aliases
    );
    const rel = encontrado?.rel;
    if (!rel) return null;
    if (rel.idGrupo && rel.idGrupo !== idGrupo) return null;

    const [identidadesA, identidadesB] = await Promise.all([
      identidade.resolverIdentidadesJid([rel.jidA]),
      identidade.resolverIdentidadesJid([rel.jidB]),
    ]);
    if (!identidadesA.length || !identidadesB.length ||
        identidade.identidadesSeSobrepoem(identidadesA, identidadesB)) {
      return null;
    }

    const participanteEhA = identidade.identidadesSeSobrepoem(
      identidadesParticipante,
      identidadesA
    );
    const participanteEhB = identidade.identidadesSeSobrepoem(
      identidadesParticipante,
      identidadesB
    );
    if (participanteEhA === participanteEhB) return null;

    return {
      chave: encontrado.key || null,
      jidA: primeiroJid([rel.jidA]),
      jidB: primeiroJid([rel.jidB]),
      identidadesA: identidade.normalizarListaJids(identidadesA),
      identidadesB: identidade.normalizarListaJids(identidadesB),
      participanteEhA,
      tipo: rel.tipo || null,
      desde: rel.desde || null,
      namoroDesde: rel.namoroDesde || null,
      casamentoDesde: rel.casamentoDesde || null,
    };
  }

  async function resolverCasalAtual({
    idGrupo,
    msg,
    relacionamentos,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('FamiliaService exige um idGrupo válido.');
    }

    const identidadesParticipante = await identidade.resolverIdentidadesRemetente(msg);
    if (!identidadesParticipante.length) {
      return { identidadesParticipante: [], casalAtual: null };
    }

    if (!relacionamentos || typeof relacionamentos[Symbol.iterator] !== 'function') {
      throw new TypeError('FamiliaService exige o estado actual de relacionamentos do grupo.');
    }

    const casalAtual = await resolverRelacionamentoAtual({
      idGrupo,
      identidadesParticipante,
      relacionamentos,
    });
    return { identidadesParticipante, casalAtual };
  }

  async function verificarCasalAtivo({
    idGrupo,
    identidadesA,
    identidadesB,
    relacionamentos,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('FamiliaService exige um idGrupo válido.');
    }
    if (!relacionamentos || typeof relacionamentos[Symbol.iterator] !== 'function') {
      throw new TypeError('FamiliaService exige o estado actual de relacionamentos do grupo.');
    }

    const [aliasesA, aliasesB] = await Promise.all([
      identidade.resolverIdentidadesJid(identidade.normalizarListaJids(identidadesA)),
      identidade.resolverIdentidadesJid(identidade.normalizarListaJids(identidadesB)),
    ]);
    const idsA = identidade.normalizarListaJids(aliasesA);
    const idsB = identidade.normalizarListaJids(aliasesB);
    if (!idsA.length || !idsB.length ||
        identidade.identidadesSeSobrepoem(idsA, idsB)) {
      return false;
    }

    const casalAtual = await resolverRelacionamentoAtual({
      idGrupo,
      identidadesParticipante: idsA,
      relacionamentos,
    });
    if (!casalAtual) return false;

    const mesmaOrdem =
      identidade.identidadesSeSobrepoem(idsA, casalAtual.identidadesA) &&
      identidade.identidadesSeSobrepoem(idsB, casalAtual.identidadesB);
    const ordemInvertida =
      identidade.identidadesSeSobrepoem(idsA, casalAtual.identidadesB) &&
      identidade.identidadesSeSobrepoem(idsB, casalAtual.identidadesA);

    return mesmaOrdem || ordemInvertida;
  }

  async function obterVisaoDoParticipante({
    idGrupo,
    msg,
    relacionamentos,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('FamiliaService exige um idGrupo válido.');
    }

    const { identidadesParticipante, casalAtual } = await resolverCasalAtual({
      idGrupo,
      msg,
      relacionamentos,
    });
    if (!identidadesParticipante.length) {
      return {
        idGrupo,
        identidadesParticipante: [],
        casalAtual: null,
        filhos: [],
        familiasAdotivas: [],
        nucleos: [],
      };
    }

    const [filhosDoParticipante, familiasAdotivas] = await Promise.all([
      filhoRepository.listarPorResponsavel({
        idGrupo,
        identidades: identidadesParticipante,
        ordem: 'nascimento',
      }),
      filhoRepository.listarPorPessoaAdotada({
        idGrupo,
        identidades: identidadesParticipante,
        ordem: 'adocao',
      }),
    ]);

    const filhosPorId = new Map();
    for (const filho of filhosDoParticipante) adicionarFilho(filhosPorId, filho);

    let filhosDoCasalAtual = [];
    if (casalAtual) {
      filhosDoCasalAtual = await filhoRepository.listarPorCasal({
        idGrupo,
        identidadesA: casalAtual.identidadesA,
        identidadesB: casalAtual.identidadesB,
        ordem: 'nascimento',
      });
      for (const filho of filhosDoCasalAtual) adicionarFilho(filhosPorId, filho);
    }

    const cacheIdentidades = new Map();
    const paresAdotivos = new Map();
    const paresResolvidos = await Promise.all(
      familiasAdotivas.map(familia =>
        resolverParNucleo(
          [familia.jidA],
          [familia.jidB],
          cacheIdentidades
        )
      )
    );

    for (const par of paresResolvidos) {
      if (par && !paresAdotivos.has(par.chave)) {
        paresAdotivos.set(par.chave, par);
      }
    }

    // A pessoa adoptada vê os pais e os irmãos do mesmo par. A consulta usa
    // todos os aliases PN/LID e ocorre uma única vez para cada núcleo distinto.
    const irmaosPorNucleo = await Promise.all(
      [...paresAdotivos.values()].map(par =>
        filhoRepository.listarPorCasal({
          idGrupo,
          identidadesA: par.identidadesA,
          identidadesB: par.identidadesB,
          ordem: 'nascimento',
        })
      )
    );
    for (const irmaos of irmaosPorNucleo) {
      for (const filho of irmaos) adicionarFilho(filhosPorId, filho);
    }

    const nucleos = new Map();
    if (casalAtual) {
      await adicionarNucleo(
        nucleos,
        casalAtual.identidadesA,
        casalAtual.identidadesB,
        'atual',
        cacheIdentidades
      );
    }

    for (const filho of filhosPorId.values()) {
      await adicionarNucleo(
        nucleos,
        [filho.jidA],
        [filho.jidB],
        filho.adotado ? 'adotivo' : 'responsaveis',
        cacheIdentidades
      );
    }

    for (const par of paresAdotivos.values()) {
      await adicionarNucleo(
        nucleos,
        par.identidadesA,
        par.identidadesB,
        'adotivo',
        cacheIdentidades
      );
    }

    const filhos = [...filhosPorId.values()].sort((a, b) =>
      new Date(a.nascidoEm || 0).getTime() - new Date(b.nascidoEm || 0).getTime()
    );

    return {
      idGrupo,
      identidadesParticipante,
      casalAtual,
      filhosDoParticipante,
      filhosDoCasalAtual,
      familiasAdotivas,
      filhos,
      nucleos: [...nucleos.values()],
    };
  }

  return Object.freeze({
    resolverCasalAtual,
    verificarCasalAtivo,
    obterVisaoDoParticipante,
  });
}

module.exports = {
  criarFamiliaService,
};
