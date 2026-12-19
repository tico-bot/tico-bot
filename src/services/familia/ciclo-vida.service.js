'use strict';

const { REGRAS_FAMILIA, ATRIBUTOS_FILHO, UM_DIA_MS } = require('./config');
const {
  aplicarDecaimentoBlocos,
  estaDoente,
} = require('./estado-filho');
const identidadePadrao = require('./identidade');
const { normalizarData } = require('../../utils/tempo');
const { scheduleInterval: scheduleIntervalPadrao } = require('../tico-scheduler');

function converterData(valor, campo) {
  try {
    return normalizarData(valor);
  } catch {
    throw new TypeError(campo + ' precisa ser uma data válida.');
  }
}

function criarCicloVidaService(dependencias = {}) {
  const filhoRepository = dependencias.filhoRepository;
  const familiaService = dependencias.familiaService;
  const identidade = dependencias.identidade || identidadePadrao;
  const now = dependencias.now || (() => new Date());
  const scheduleInterval = dependencias.scheduleInterval || scheduleIntervalPadrao;
  const logger = dependencias.logger || console;
  const nomeAgendador = dependencias.nomeAgendador || 'familia-life-cycle-attributes';

  if (!filhoRepository ||
      typeof filhoRepository.listarTodosParaCicloVida !== 'function' ||
      typeof filhoRepository.removerVinculosAdotivosDaPessoa !== 'function') {
    throw new TypeError('CicloVidaService precisa de um FilhoRepository completo para o ciclo de vida.');
  }
  if (!familiaService || typeof familiaService.verificarCasalAtivo !== 'function') {
    throw new TypeError('CicloVidaService precisa do FamiliaService.');
  }
  if (!identidade ||
      typeof identidade.normalizarListaJids !== 'function' ||
      typeof identidade.resolverIdentidadesJid !== 'function' ||
      typeof identidade.identidadesSeSobrepoem !== 'function') {
    throw new TypeError('CicloVidaService precisa do adapter Tico Identity.');
  }
  if (typeof scheduleInterval !== 'function') {
    throw new TypeError('CicloVidaService precisa do scheduler central do Tico.');
  }

  function obterDataAtual(valor) {
    return converterData(valor === undefined ? now() : valor, 'now');
  }

  async function atualizarAtributosFilho(filho, instante) {
    if (!filho || typeof filho.save !== 'function') {
      throw new TypeError('A atualização de atributos exige um documento Filho persistível.');
    }

    const agora = obterDataAtual(instante);
    const base = filho.ultimaAtualizacaoAtributos
      ? (() => {
        try { return converterData(filho.ultimaAtualizacaoAtributos, 'ultimaAtualizacaoAtributos'); }
        catch { return null; }
      })()
      : null;

    let blocos = 0;
    let inicializado = false;
    let descansoConcluido = false;
    let perdaSonoForaDoDescanso = 0;

    if (!base) {
      // Compatibilidade: documentos legados recebem um marco inicial agora.
      // Não aplicamos perdas retroactivas para tempo anterior à migração.
      filho.ultimaAtualizacaoAtributos = agora;
      inicializado = true;
    } else if (agora.getTime() >= base.getTime()) {
      blocos = Math.floor(
        (agora.getTime() - base.getTime()) / REGRAS_FAMILIA.INTERVALO_ATRIBUTOS_MS
      );
      if (blocos > 0) {
        const inicioDescanso = filho.ultimoSono
          ? new Date(filho.ultimoSono).getTime()
          : NaN;
        const fimDescansoPersistido = filho.descansoAte
          ? new Date(filho.descansoAte).getTime()
          : NaN;
        const fimDescanso = Number.isFinite(fimDescansoPersistido)
          ? fimDescansoPersistido
          : Number.isFinite(inicioDescanso)
            ? inicioDescanso + REGRAS_FAMILIA.DURACAO_DESCANSO_MS
            : NaN;

        let blocosEmDescanso = 0;
        if (Number.isFinite(inicioDescanso) && Number.isFinite(fimDescanso)) {
          for (let indice = 1; indice <= blocos; indice++) {
            const instanteBloco = base.getTime() +
              indice * REGRAS_FAMILIA.INTERVALO_ATRIBUTOS_MS;
            if (instanteBloco > inicioDescanso && instanteBloco <= fimDescanso) {
              blocosEmDescanso++;
            }
          }
        }

        const blocosSonoNormais = Math.max(0, blocos - blocosEmDescanso);
        perdaSonoForaDoDescanso = blocosSonoNormais * ATRIBUTOS_FILHO.sono.decaimento;
        const atributos = aplicarDecaimentoBlocos(filho, blocos);
        atributos.sono = Math.max(
          0,
          Number(filho.sono ?? ATRIBUTOS_FILHO.sono.inicial) - perdaSonoForaDoDescanso
        );
        Object.assign(filho, atributos);
        filho.ultimaAtualizacaoAtributos = new Date(
          base.getTime() + blocos * REGRAS_FAMILIA.INTERVALO_ATRIBUTOS_MS
        );
      }
    }

    const fimDescanso = filho.descansoAte ? new Date(filho.descansoAte).getTime() : NaN;
    if (Number.isFinite(fimDescanso) && fimDescanso <= agora.getTime()) {
      if (typeof filhoRepository.concluirDescansoAtomico === 'function') {
        const atualizado = await filhoRepository.concluirDescansoAtomico({
          idGrupo: filho.idGrupo,
          filhoId: filho._id,
          agora,
          ganho: 40,
          perdaSono: perdaSonoForaDoDescanso,
        });
        if (atualizado) {
          filho.sono = atualizado.sono;
          filho.descansoAte = null;
          descansoConcluido = true;
        } else if (typeof filhoRepository.buscarPorId === 'function') {
          const atual = await filhoRepository.buscarPorId({
            idGrupo: filho.idGrupo,
            filhoId: filho._id,
            lean: true,
          });
          if (!atual) throw new Error('O filho deixou de existir durante a conclusão do descanso.');
          filho.sono = atual.sono;
          filho.descansoAte = atual.descansoAte || null;
          descansoConcluido = !atual.descansoAte;
        }
      } else {
        filho.sono = Math.min(
          100,
          Math.max(0, Number(filho.sono ?? 100) - perdaSonoForaDoDescanso) + 40
        );
        filho.descansoAte = null;
        descansoConcluido = true;
      }
    }

    const estavaDoente = Boolean(filho.doente);
    if (estaDoente(filho)) filho.doente = true;

    const alterado = inicializado || blocos > 0 || descansoConcluido || (!estavaDoente && filho.doente);
    if (alterado) await filho.save();

    return {
      alterado,
      inicializado,
      blocosAplicados: blocos,
      doente: Boolean(filho.doente),
    };
  }

  async function resolverAliases(jid) {
    const inicial = identidade.normalizarListaJids([jid]);
    if (!inicial.length) return [];
    try {
      const aliases = await identidade.resolverIdentidadesJid(inicial);
      return [...new Set([...inicial, ...identidade.normalizarListaJids(aliases)])];
    } catch {
      return inicial;
    }
  }

  async function atualizarGuarda(filho, relacionamentos, instante) {
    if (!filho || typeof filho.save !== 'function' ||
        !filho.idGrupo || !filho.jidA || !filho.jidB) {
      throw new TypeError('A atualização de guarda exige um Filho com grupo e dois responsáveis.');
    }

    const agora = obterDataAtual(instante);
    const juntos = await familiaService.verificarCasalAtivo({
      idGrupo: filho.idGrupo,
      identidadesA: [filho.jidA],
      identidadesB: [filho.jidB],
      relacionamentos,
    });

    if (juntos) {
      if (filho.guardaAtual !== null) {
        filho.guardaAtual = null;
        await filho.save();
      }
      return null;
    }

    const [aliasesA, aliasesB] = await Promise.all([
      resolverAliases(filho.jidA),
      resolverAliases(filho.jidB),
    ]);
    if (!aliasesA.length || !aliasesB.length ||
        identidade.identidadesSeSobrepoem(aliasesA, aliasesB)) {
      throw new Error('Não foi possível confirmar a identidade dos responsáveis pela guarda.');
    }

    const guardaAtual = identidade.normalizarListaJids([filho.guardaAtual])[0] || null;
    const aliasesGuarda = guardaAtual ? await resolverAliases(guardaAtual) : [];
    const guardaEhA = aliasesGuarda.length &&
      identidade.identidadesSeSobrepoem(aliasesGuarda, aliasesA);
    const guardaEhB = aliasesGuarda.length &&
      identidade.identidadesSeSobrepoem(aliasesGuarda, aliasesB);

    if (guardaEhA === guardaEhB) {
      filho.guardaAtual = filho.jidA;
      filho.ultimaTroca = agora;
      await filho.save();
      return filho.guardaAtual;
    }

    let ultimaTroca = null;
    try {
      ultimaTroca = filho.ultimaTroca
        ? converterData(filho.ultimaTroca, 'ultimaTroca')
        : null;
    } catch {
      ultimaTroca = null;
    }

    if (!ultimaTroca) {
      filho.ultimaTroca = agora;
      await filho.save();
      return filho.guardaAtual;
    }

    if (agora.getTime() - ultimaTroca.getTime() >= UM_DIA_MS) {
      filho.guardaAtual = guardaEhA ? filho.jidB : filho.jidA;
      filho.ultimaTroca = agora;
      await filho.save();
    }

    return filho.guardaAtual;
  }

  async function processarCicloDeAtributos(instante) {
    const agora = obterDataAtual(instante);
    const filhos = await filhoRepository.listarTodosParaCicloVida({ lean: false });
    const resumo = {
      examinados: 0,
      actualizados: 0,
      inicializados: 0,
      blocosAplicados: 0,
      doentes: 0,
      falhas: 0,
    };

    for (const filho of filhos) {
      resumo.examinados++;
      try {
        const resultado = await atualizarAtributosFilho(filho, agora);
        if (resultado.alterado) resumo.actualizados++;
        if (resultado.inicializado) resumo.inicializados++;
        resumo.blocosAplicados += resultado.blocosAplicados;
        if (resultado.doente) resumo.doentes++;
      } catch (erro) {
        resumo.falhas++;
        logger.error('[Tico Família][Ciclo de vida] Falha ao actualizar filho:', erro?.message || erro);
      }
    }

    return resumo;
  }

  async function tratarSaidaPessoaAdotada({ idGrupo, identidades } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('O encerramento do vínculo exige um idGrupo válido.');
    }
    const ids = identidade.normalizarListaJids(identidades);
    if (!ids.length) {
      return { filhos: [], quantidadeRemovida: 0 };
    }

    // O runtime já expande PN/LID através do Tico Identity. Aqui apenas
    // normalizamos o conjunto recebido e encerramos vínculos reais adoptivos.
    return filhoRepository.removerVinculosAdotivosDaPessoa({
      idGrupo,
      identidades: ids,
    });
  }

  function iniciarAgendador({ initialDelayMs = 0 } = {}) {
    return scheduleInterval(
      nomeAgendador,
      () => processarCicloDeAtributos(),
      REGRAS_FAMILIA.INTERVALO_ATRIBUTOS_MS,
      {
        initialDelayMs,
        preventOverlap: true,
        unref: true,
        onError: erro => logger.error(
          '[Tico Família][Ciclo de vida] Falha no ciclo de atributos:',
          erro?.stack || erro?.message || erro
        ),
      }
    );
  }

  return Object.freeze({
    atualizarAtributosFilho,
    atualizarGuarda,
    processarCicloDeAtributos,
    tratarSaidaPessoaAdotada,
    iniciarAgendador,
  });
}

module.exports = {
  criarCicloVidaService,
};
