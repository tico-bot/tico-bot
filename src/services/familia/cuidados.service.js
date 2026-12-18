'use strict';

const { REGRAS_FAMILIA } = require('./config');
const identidadePadrao = require('./identidade');
const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');

function criarCuidadosService(dependencias = {}) {
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const cicloVidaService = dependencias.cicloVidaService;
  const identidade = dependencias.identidade || identidadePadrao;
  const now = dependencias.now || (() => new Date());

  if (!filhoRepository ||
      typeof filhoRepository.listarPorResponsavel !== 'function' ||
      typeof filhoRepository.aplicarCuidadoAtomico !== 'function' ||
      typeof filhoRepository.buscarPorId !== 'function') {
    throw new TypeError('CuidadosService precisa de um FilhoRepository válido.');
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

  function calcularRestante(ultimoCuidado, agora) {
    if (!ultimoCuidado) return 0;
    const timestamp = new Date(ultimoCuidado).getTime();
    if (!Number.isFinite(timestamp)) return 0;
    return Math.max(
      0,
      REGRAS_FAMILIA.COOLDOWN_CUIDADO_MS - (agora.getTime() - timestamp)
    );
  }

  async function cuidarFilhos({ idGrupo, msg, relacionamentos } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw new TypeError('O cuidado familiar exige um idGrupo válido.');
    }

    const identidades = await identidade.resolverIdentidadesRemetente(msg);
    if (!Array.isArray(identidades) || identidades.length === 0) {
      return { status: 'participante_nao_identificado', resultados: [] };
    }

    const filhos = await filhoRepository.listarPorResponsavel({
      idGrupo,
      identidades,
      ordem: 'nascimento',
      lean: false,
    });
    if (!filhos.length) return { status: 'nenhum_filho', resultados: [] };

    const resultados = [];
    const agora = new Date(now());
    if (!Number.isFinite(agora.getTime())) {
      throw new TypeError('O relógio do cuidado devolveu uma data inválida.');
    }

    for (const filho of filhos) {
      try {
        await cicloVidaService.atualizarAtributosFilho(filho, agora);
        const guarda = await cicloVidaService.atualizarGuarda(
          filho,
          relacionamentos,
          agora
        );

        if (guarda !== null && !identidade.identidadesSeSobrepoem(
          identidades,
          [guarda]
        )) {
          resultados.push({
            status: 'guarda_de_outro_responsavel',
            filho,
            guarda,
          });
          continue;
        }

        const atualizado = await filhoRepository.aplicarCuidadoAtomico({
          idGrupo,
          filhoId: filho._id,
          identidades,
          agora,
          cooldownMs: REGRAS_FAMILIA.COOLDOWN_CUIDADO_MS,
        });

        if (atualizado) {
          resultados.push({ status: 'cuidado_aplicado', filho: atualizado });
          continue;
        }

        const atual = await filhoRepository.buscarPorId({
          idGrupo,
          filhoId: filho._id,
          lean: true,
        });
        if (!atual) {
          resultados.push({ status: 'filho_indisponivel', filhoId: filho._id });
          continue;
        }

        const restanteMs = calcularRestante(atual.ultimoCuidado, agora);
        resultados.push(restanteMs > 0
          ? { status: 'cooldown', filho: atual, restanteMs }
          : { status: 'atualizacao_concorrente', filho: atual });
      } catch (erro) {
        resultados.push({
          status: 'falha',
          filhoId: filho._id,
          erro: {
            code: erro?.code || 'CUIDADO_FALHOU',
            message: String(erro?.message || erro).slice(0, 300),
          },
        });
      }
    }

    const aplicados = resultados.filter(item => item.status === 'cuidado_aplicado').length;
    const bloqueados = resultados.length - aplicados;
    return {
      status: aplicados ? 'concluido' : 'nenhum_cuidado_disponivel',
      resultados,
      aplicados,
      bloqueados,
    };
  }

  return Object.freeze({
    cuidarFilhos,
  });
}

module.exports = {
  criarCuidadosService,
};
