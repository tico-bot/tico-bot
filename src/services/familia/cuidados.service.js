'use strict';

const identidadePadrao = require('./identidade');
const { REGRAS_FAMILIA } = require('./config');
const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');
const {
  normalizarNomeFilho,
  formatarNomeFilhoParaSelecao,
  selecionarFilhoPorNome,
} = require('./nome-filho');

const ACOES_FAMILIA = Object.freeze({
  alimentar: Object.freeze({
    atributo: 'fome',
    campoCooldown: 'ultimoAlimento',
    cooldownMs: REGRAS_FAMILIA.COOLDOWN_CUIDADO_INDIVIDUAL_MS,
    itens: Object.freeze({
      papinha: 30,
      leiteinfantil: 20,
      frutas: 25,
      sopa: 35,
      refeicao: 45,
    }),
  }),
  carinho: Object.freeze({
    atributo: 'felicidade',
    campoCooldown: 'ultimoCarinho',
    cooldownMs: REGRAS_FAMILIA.COOLDOWN_CUIDADO_INDIVIDUAL_MS,
    ganho: 20,
  }),
  brincar: Object.freeze({
    atributo: 'alegria',
    campoCooldown: 'ultimaBrincadeira',
    cooldownMs: REGRAS_FAMILIA.COOLDOWN_CUIDADO_INDIVIDUAL_MS,
    itens: Object.freeze({
      blocos: 20,
      bolainfantil: 15,
      boneca: 20,
      peluciafamilia: 15,
      livroinfantil: 10,
    }),
  }),
  dormir: Object.freeze({
    atributo: 'sono',
    campoCooldown: 'ultimoSono',
    cooldownMs: REGRAS_FAMILIA.COOLDOWN_DESCANSO_MS,
    descansoMs: REGRAS_FAMILIA.DURACAO_DESCANSO_MS,
    ganho: 40,
  }),
});

function embaralharItens(itens, random = Math.random) {
  const resultado = [...itens];
  for (let indice = resultado.length - 1; indice > 0; indice--) {
    const sorteio = Number(random());
    const fracao = Number.isFinite(sorteio)
      ? Math.max(0, Math.min(0.999999999, sorteio))
      : 0;
    const destino = Math.floor(fracao * (indice + 1));
    [resultado[indice], resultado[destino]] = [resultado[destino], resultado[indice]];
  }
  return resultado;
}

function criarCuidadosService(dependencias = {}) {
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const cicloVidaService = dependencias.cicloVidaService;
  const identidade = dependencias.identidade || identidadePadrao;
  const now = dependencias.now || (() => new Date());
  const random = dependencias.random || Math.random;

  if (!filhoRepository ||
      typeof filhoRepository.listarPorResponsavel !== 'function' ||
      typeof filhoRepository.aplicarAcaoFamiliaAtomico !== 'function' ||
      typeof filhoRepository.iniciarDescansoAtomico !== 'function' ||
      typeof filhoRepository.buscarPorId !== 'function' ||
      typeof filhoRepository.consumirItemFamilia !== 'function' ||
      typeof filhoRepository.devolverItemFamilia !== 'function') {
    throw new TypeError('CuidadosService precisa de um FilhoRepository com operações familiares completas.');
  }
  if (!cicloVidaService ||
      typeof cicloVidaService.atualizarAtributosFilho !== 'function' ||
      typeof cicloVidaService.atualizarGuarda !== 'function') {
    throw new TypeError('CuidadosService precisa do CicloVidaService.');
  }
  if (!identidade ||
      typeof identidade.resolverIdentidadesRemetente !== 'function' ||
      typeof identidade.identidadesSeSobrepoem !== 'function') {
    throw new TypeError('CuidadosService precisa do adapter central de identidade.');
  }

  async function resolverFilho({ idGrupo, identidades, nomeFilho }) {
    const filhos = await filhoRepository.listarPorResponsavel({
      idGrupo,
      identidades,
      ordem: 'nascimento',
      lean: false,
    });
    const selecao = selecionarFilhoPorNome(filhos, nomeFilho);
    if (selecao.status !== 'nome_ambiguo') return selecao;
    return {
      ...selecao,
      filhos: selecao.filhos.map(filho => ({
        nome: formatarNomeFilhoParaSelecao(filho),
        sexo: filho.sexo,
        adotado: Boolean(filho.adotado),
      })),
    };
  }

  async function validarResponsavelEGuarda(filho, identidades, relacionamentos, agora) {
    await cicloVidaService.atualizarAtributosFilho(filho, agora);
    const guarda = await cicloVidaService.atualizarGuarda(filho, relacionamentos, agora);
    if (guarda !== null && !identidade.identidadesSeSobrepoem(identidades, [guarda])) {
      return { status: 'guarda_de_outro_responsavel', guarda };
    }
    return { status: 'elegivel' };
  }

  async function executarAcao({
    idGrupo,
    msg,
    nomeFilho,
    acao,
    item = null,
    relacionamentos,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('O cuidado familiar exige um idGrupo válido.');
    }
    const regra = ACOES_FAMILIA[acao];
    if (!regra) throw new TypeError('Ação de cuidado familiar desconhecida.');

    const identidades = await identidade.resolverIdentidadesRemetente(msg);
    if (!Array.isArray(identidades) || identidades.length === 0) {
      return { status: 'participante_nao_identificado' };
    }

    const alvo = await resolverFilho({ idGrupo, identidades, nomeFilho });
    if (alvo.status !== 'encontrado') return alvo;
    const filho = alvo.filho;
    const agora = new Date(now());
    if (!Number.isFinite(agora.getTime())) {
      throw new TypeError('O relógio do cuidado devolveu uma data inválida.');
    }

    const guarda = await validarResponsavelEGuarda(filho, identidades, relacionamentos, agora);
    if (guarda.status !== 'elegivel') return { ...guarda, filho };

    if (Number(filho[regra.atributo] ?? 100) >= 100) {
      return { status: 'atributo_cheio', filho, atributo: regra.atributo };
    }

    if (acao === 'dormir') {
      if (filho.descansoAte && new Date(filho.descansoAte).getTime() > agora.getTime()) {
        return {
          status: 'descanso_em_andamento',
          filho,
          restanteMs: new Date(filho.descansoAte).getTime() - agora.getTime(),
        };
      }
      const atualizado = await filhoRepository.iniciarDescansoAtomico({
        idGrupo,
        filhoId: filho._id,
        identidades,
        agora,
        descansoAte: new Date(agora.getTime() + regra.descansoMs),
        cooldownMs: regra.cooldownMs,
      });
      if (atualizado) {
        return {
          status: 'descanso_iniciado',
          filho: atualizado,
          terminaEm: atualizado.descansoAte,
          ganhoPrevisto: regra.ganho,
        };
      }
      const atual = await filhoRepository.buscarPorId({ idGrupo, filhoId: filho._id, lean: true });
      if (atual?.descansoAte && new Date(atual.descansoAte).getTime() > agora.getTime()) {
        return {
          status: 'descanso_em_andamento',
          filho: atual,
          restanteMs: new Date(atual.descansoAte).getTime() - agora.getTime(),
        };
      }
      return {
        status: 'cooldown',
        filho: atual || filho,
        restanteMs: regra.cooldownMs,
      };
    }

    let ganho = regra.ganho;
    let itemConsumido = false;
    let carteiraItemConsumido = null;
    if (regra.itens) {
      const itemNormalizado = normalizarNomeFilho(item).replace(/\s/gu, '');
      const itensDisponiveis = Object.keys(regra.itens);
      const selecaoAutomatica = !item && acao === 'alimentar';
      if (item && !Object.hasOwn(regra.itens, itemNormalizado)) {
        return {
          status: 'item_invalido',
          acao,
          itensDisponiveis,
        };
      }

      const ordemTentativa = item
        ? [itemNormalizado]
        : selecaoAutomatica
          ? embaralharItens(itensDisponiveis, random)
          : [];

      let consumo = null;
      for (const candidato of ordemTentativa) {
        consumo = await filhoRepository.consumirItemFamilia({
          idGrupo,
          identidades,
          item: candidato,
        });
        if (consumo) {
          item = candidato;
          break;
        }
      }

      if (!consumo) {
        return {
          status: item || selecaoAutomatica ? 'item_indisponivel' : 'item_invalido',
          acao,
          filho,
          item: item || null,
          itensDisponiveis,
        };
      }
      itemConsumido = true;
      carteiraItemConsumido = consumo.idWhatsApp || consumo.carteira?.idWhatsApp || null;
      ganho = regra.itens[item];
    }

    try {
      const atualizado = await filhoRepository.aplicarAcaoFamiliaAtomico({
        idGrupo,
        filhoId: filho._id,
        identidades,
        agora,
        atributo: regra.atributo,
        ganho,
        campoCooldown: regra.campoCooldown,
        cooldownMs: regra.cooldownMs,
      });
      if (atualizado) {
        return {
          status: 'acao_concluida',
          acao,
          filho: atualizado,
          atributo: regra.atributo,
          ganhoAplicado: Math.min(ganho, 100 - Number(filho[regra.atributo] ?? 100)),
          item,
        };
      }

      if (itemConsumido) {
        await filhoRepository.devolverItemFamilia({
          idGrupo,
          identidades,
          idWhatsApp: carteiraItemConsumido,
          item,
        });
        itemConsumido = false;
      }
      const atual = await filhoRepository.buscarPorId({ idGrupo, filhoId: filho._id, lean: true });
      if (!atual) return { status: 'filho_indisponivel' };
      if (Number(atual[regra.atributo] ?? 100) >= 100) {
        return { status: 'atributo_cheio', filho: atual, atributo: regra.atributo };
      }
      return { status: 'cooldown', filho: atual, campoCooldown: regra.campoCooldown };
    } catch (erro) {
      if (itemConsumido) {
        try {
          await filhoRepository.devolverItemFamilia({
            idGrupo,
            identidades,
            idWhatsApp: carteiraItemConsumido,
            item,
          });
        } catch (erroEstorno) {
          const critico = new Error(
            'A ação falhou e não foi possível devolver o item ao inventário.',
            { cause: erro }
          );
          critico.code = 'CARE_ITEM_REFUND_FAILED';
          critico.refundError = erroEstorno;
          throw critico;
        }
      }
      throw erro;
    }
  }

  function alimentarFilho(args = {}) {
    return executarAcao({ ...args, acao: 'alimentar' });
  }
  function dormirFilho(args = {}) {
    return executarAcao({ ...args, acao: 'dormir' });
  }
  function demonstrarCarinho(args = {}) {
    return executarAcao({ ...args, acao: 'carinho' });
  }
  function brincarComFilho(args = {}) {
    return executarAcao({ ...args, acao: 'brincar' });
  }

  return Object.freeze({
    alimentarFilho,
    dormirFilho,
    demonstrarCarinho,
    brincarComFilho,
    executarAcao,
    resolverFilho,
  });
}

module.exports = {
  ACOES_FAMILIA,
  normalizarNomeFilho,
  criarCuidadosService,
};
