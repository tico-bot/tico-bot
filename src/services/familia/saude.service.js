'use strict';

const mongoosePadrao = require('mongoose');
const { REGRAS_FAMILIA } = require('./config');
const identidadePadrao = require('./identidade');
const {
  alterarGold: alterarGoldPadrao,
  getCarteira: getCarteiraPadrao,
} = require('../../utils/carteira');
const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');
const capacidadePadrao = require('./capacidade.service');
const { selecionarFilhoPorNome } = require('./nome-filho');

const ERROS_TRANSACAO_NAO_SUPORTADA = /replica set|standalone|Transaction numbers|does not support transactions/i;

function coletarMensagensErro(erro, visitados = new Set()) {
  if (typeof erro === 'string') return [erro];
  if (!erro || typeof erro !== 'object' || visitados.has(erro)) return [];
  visitados.add(erro);

  const mensagens = [erro.message, erro.errmsg, erro.errorResponse?.errmsg]
    .filter(valor => typeof valor === 'string' && valor.trim());
  mensagens.push(...coletarMensagensErro(erro.cause, visitados));
  mensagens.push(...coletarMensagensErro(erro.originalError, visitados));
  mensagens.push(...coletarMensagensErro(erro.errorResponse, visitados));
  return mensagens;
}

function transacaoNaoSuportada(erro) {
  return ERROS_TRANSACAO_NAO_SUPORTADA.test(coletarMensagensErro(erro).join('\\n'));
}

function criarSaudeService(dependencias = {}) {
  const mongoose = dependencias.mongoose || mongoosePadrao;
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const identidade = dependencias.identidade || identidadePadrao;
  const capacidadeService = dependencias.capacidadeService || capacidadePadrao;
  const alterarGold = dependencias.alterarGold || alterarGoldPadrao;
  const getCarteira = dependencias.getCarteira || getCarteiraPadrao;
  const now = dependencias.now || (() => new Date());
  const cicloVidaPadrao = dependencias.cicloVidaService || null;
  const logger = dependencias.logger || console;
  const descricaoDebito = dependencias.descricaoDebito || 'Remédio para filho';

  if (!filhoRepository ||
      typeof filhoRepository.listarPorResponsavel !== 'function' ||
      typeof filhoRepository.buscarPorId !== 'function') {
    throw new TypeError('SaudeService precisa de um FilhoRepository válido.');
  }
  if (!identidade ||
      typeof identidade.normalizarListaJids !== 'function' ||
      typeof identidade.resolverIdentidadesRemetente !== 'function' ||
      typeof identidade.resolverIdentidadesJid !== 'function') {
    throw new TypeError('SaudeService precisa do adapter central de identidade.');
  }
  if (!capacidadeService || typeof capacidadeService.executarComNucleo !== 'function') {
    throw new TypeError('SaudeService precisa do serviço de capacidade familiar.');
  }
  if (typeof alterarGold !== 'function' ||
      typeof getCarteira !== 'function' ||
      typeof mongoose?.startSession !== 'function') {
    throw new TypeError('SaudeService precisa da carteira central e de sessões MongoDB.');
  }

  async function aliasesDoResponsavel(jid) {
    const inicial = identidade.normalizarListaJids([jid]);
    if (!inicial.length) return [];
    try {
      const resolvidas = await identidade.resolverIdentidadesJid(inicial);
      return [...new Set([...inicial, ...identidade.normalizarListaJids(resolvidas)])];
    } catch {
      return inicial;
    }
  }

  function capturarEstadoSaude(filho) {
    return {
      doente: filho.doente,
      felicidade: filho.felicidade,
      fome: filho.fome,
      sono: filho.sono,
      alegria: filho.alegria,
      ultimaAtualizacaoAtributos: filho.ultimaAtualizacaoAtributos,
    };
  }

  function restaurarEstadoSaude(filho, estado) {
    Object.assign(filho, estado);
  }

  function aplicarCura(filho, instante) {
    filho.doente = false;
    filho.felicidade = 60;
    filho.fome = 60;
    filho.sono = 60;
    filho.alegria = 60;
    filho.ultimaAtualizacaoAtributos = new Date(instante);
  }

  async function tentarTransacao(filho, idUsuario, idGrupo, agora) {
    const session = await mongoose.startSession();
    const estadoOriginal = capturarEstadoSaude(filho);
    let carteira;
    try {
      await session.withTransaction(async () => {
        carteira = await alterarGold(
          idUsuario,
          idGrupo,
          -REGRAS_FAMILIA.CUSTO_REMEDIO,
          descricaoDebito,
          { session }
        );
        aplicarCura(filho, agora);
        await filho.save({ session });
      });
      return { suportada: true, carteira, filho };
    } catch (erro) {
      restaurarEstadoSaude(filho, estadoOriginal);
      if (!transacaoNaoSuportada(erro)) {
        throw erro;
      }
      return { suportada: false };
    } finally {
      try {
        await session.endSession();
      } catch (erro) {
        logger.warn('[Tico Família][Saúde] Falha ao encerrar sessão MongoDB:', erro?.message || erro);
      }
    }
  }

  async function curarComCompensacao(filho, idUsuario, idGrupo, instante) {
    const estadoOriginal = capturarEstadoSaude(filho);
    const carteira = await alterarGold(
      idUsuario,
      idGrupo,
      -REGRAS_FAMILIA.CUSTO_REMEDIO,
      descricaoDebito
    );

    aplicarCura(filho, instante);
    try {
      await filho.save();
      return { carteira, filho };
    } catch (erroOriginal) {
      restaurarEstadoSaude(filho, estadoOriginal);
      try {
        await alterarGold(
          idUsuario,
          idGrupo,
          REGRAS_FAMILIA.CUSTO_REMEDIO,
          'Estorno do remédio para filho'
        );
      } catch (erroEstorno) {
        logger.error(
          '[Tico Família][Saúde] Falha crítica ao estornar débito de remédio:',
          erroEstorno?.stack || erroEstorno?.message || erroEstorno
        );
        const erroCritico = new Error(
          'O remédio falhou e o estorno não pôde ser confirmado. É necessária conferência administrativa.',
          { cause: erroOriginal }
        );
        erroCritico.code = 'MEDICINE_REFUND_FAILED';
        erroCritico.refundError = erroEstorno;
        throw erroCritico;
      }
      throw erroOriginal;
    }
  }

  async function comprarRemedio({
    idGrupo,
    msg,
    nomeFilho,
    cicloVidaService = cicloVidaPadrao,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('A compra do remédio exige um idGrupo válido.');
    }

    const identidades = identidade.normalizarListaJids(
      await identidade.resolverIdentidadesRemetente(msg)
    );
    if (!identidades.length) return { status: 'participante_nao_identificado' };

    const filhos = await filhoRepository.listarPorResponsavel({
      idGrupo,
      identidades,
      ordem: 'nascimento',
      lean: false,
    });
    const selecao = selecionarFilhoPorNome(filhos, nomeFilho);
    if (selecao.status !== 'encontrado') return selecao;
    const primeiroDoente = selecao.filho;
    if (!primeiroDoente.doente) return { status: 'filho_nao_doente', filho: primeiroDoente };

    const [aliasesA, aliasesB] = await Promise.all([
      aliasesDoResponsavel(primeiroDoente.jidA),
      aliasesDoResponsavel(primeiroDoente.jidB),
    ]);
    if (!aliasesA.length || !aliasesB.length) {
      return { status: 'identidade_familiar_indisponivel' };
    }

    return capacidadeService.executarComNucleo({
      idGrupo,
      identidadesA: aliasesA,
      identidadesB: aliasesB,
      operacao: async () => {
        // Revalida dentro da trava: outro responsável pode ter curado o filho
        // entre a procura inicial e a aquisição da capacidade.
        const filho = await filhoRepository.buscarPorId({
          idGrupo,
          filhoId: primeiroDoente._id,
          lean: false,
        });
        if (!filho?.doente) return { status: 'filho_ja_curado' };

        const instante = new Date(now());
        if (!Number.isFinite(instante.getTime())) {
          throw new TypeError('O relógio da saúde devolveu uma data inválida.');
        }
        if (cicloVidaService?.atualizarAtributosFilho) {
          await cicloVidaService.atualizarAtributosFilho(filho, instante);
        }

        try {
          const resultadoTransacao = await tentarTransacao(
            filho,
            identidades[0],
            idGrupo,
            instante
          );
          const resultado = resultadoTransacao.suportada
            ? resultadoTransacao
            : await curarComCompensacao(filho, identidades[0], idGrupo, instante);

          return {
            status: 'curado',
            filho: resultado.filho,
            carteira: resultado.carteira,
            custo: REGRAS_FAMILIA.CUSTO_REMEDIO,
            unidadeApresentacao: 'Prata',
            campoPersistidoCarteira: 'gold',
            transacaoMongo: resultadoTransacao.suportada,
          };
        } catch (erro) {
          if (erro instanceof RangeError || erro?.code === 'SALDO_INSUFICIENTE') {
            let carteira = null;
            try {
              carteira = await getCarteira(identidades[0], idGrupo);
            } catch (erroCarteira) {
              logger.warn(
                '[Tico Família][Saúde] Não foi possível consultar o saldo após débito recusado:',
                erroCarteira?.message || erroCarteira
              );
            }
            return {
              status: 'saldo_insuficiente',
              filho,
              carteira,
              custo: REGRAS_FAMILIA.CUSTO_REMEDIO,
              unidadeApresentacao: 'Prata',
            };
          }
          throw erro;
        }
      },
    });
  }

  return Object.freeze({
    comprarRemedio,
  });
}

module.exports = {
  ERROS_TRANSACAO_NAO_SUPORTADA,
  criarSaudeService,
};
