'use strict';

const { REGRAS_FAMILIA } = require('./config');
const { criarDocumentoFilhoAdotivo } = require('./adocao.dados');

function converterData(valor, campo) {
  const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(data.getTime())) {
    throw new TypeError(campo + ' precisa ser uma data válida.');
  }
  return data;
}

function criarOperacoesAdocao(dependencias = {}) {
  const adocaoRepository = dependencias.adocaoRepository;
  const filhoRepository = dependencias.filhoRepository;
  const capacidadeService = dependencias.capacidadeService;
  const resolverAliases = dependencias.resolverAliases;
  const identidade = dependencias.identidade;
  const now = dependencias.now || (() => new Date());
  const modoRepublicaAtivo = dependencias.modoRepublicaAtivo;
  const registrarLicencasAdocao = dependencias.registrarLicencasAdocao;

  for (const [nome, funcao] of Object.entries({
    atualizarEstadoCondicional: adocaoRepository?.atualizarEstadoCondicional,
    buscarPedido: adocaoRepository?.buscarPorId,
    buscarFilhoPorPedido: filhoRepository?.buscarPorSolicitacao,
    buscarPessoaAdotada: filhoRepository?.buscarPessoaAdotada,
    contarFilhos: filhoRepository?.contarPorCasal,
    criarFilho: filhoRepository?.criar,
    executarComNucleo: capacidadeService?.executarComNucleo,
    resolverAliases,
  })) {
    if (typeof funcao !== 'function') {
      throw new TypeError('OperacoesAdocao precisa da dependência ' + nome + '.');
    }
  }

  async function transicionar({
    pedido,
    estadoEsperado,
    estadoNovo,
    agora,
    restricoes = {},
    campos = {},
  }) {
    return adocaoRepository.atualizarEstadoCondicional({
      idGrupo: pedido.idGrupo,
      pedidoId: pedido._id,
      estadoEsperado,
      estadoNovo,
      restricoes,
      campos,
    });
  }

  async function expirarPedido(pedido, estadoEsperado, agora, restricoes = {}) {
    return transicionar({
      pedido,
      estadoEsperado,
      estadoNovo: 'expirada',
      agora,
      restricoes,
      campos: {
        aguardandoAdotado: false,
        processamentoEm: null,
      },
    });
  }

  async function cancelarPorRegra(
    pedido,
    motivo,
    { aguardandoAdotado = false } = {}
  ) {
    const atualizado = await transicionar({
      pedido,
      estadoEsperado: 'processando',
      estadoNovo: 'cancelada',
      agora: converterData(now(), 'now'),
      restricoes: { aguardandoAdotado },
      campos: { aguardandoAdotado: false, processamentoEm: null },
    });
    if (!atualizado) return { status: 'pedido_alterado', pedido };
    return { status: 'cancelada', motivo, pedido: atualizado };
  }

  async function marcarAceita(pedido, filho, agora) {
    const atualizado = await transicionar({
      pedido,
      estadoEsperado: 'processando',
      estadoNovo: 'aceita',
      agora,
      restricoes: { aguardandoAdotado: false },
      campos: {
        aguardandoAdotado: false,
        aceitaEm: agora,
        filhoId: filho._id,
        processamentoEm: null,
      },
    });

    if (atualizado) {
      return { status: 'adocao_concluida', pedido: atualizado, filho, recuperada: false };
    }

    const [pedidoAtual, filhoAtual] = await Promise.all([
      adocaoRepository.buscarPorId({
        idGrupo: pedido.idGrupo,
        pedidoId: pedido._id,
        lean: true,
      }),
      filhoRepository.buscarPorSolicitacao({
        idGrupo: pedido.idGrupo,
        solicitacaoId: pedido._id,
        lean: true,
      }),
    ]);

    if (pedidoAtual?.status === 'aceita' &&
        String(pedidoAtual.filhoId || '') === String(filho._id || '')) {
      return {
        status: 'adocao_concluida',
        pedido: pedidoAtual,
        filho: filhoAtual || filho,
        recuperada: true,
      };
    }

    return {
      status: 'confirmacao_pendente',
      pedido: pedidoAtual || pedido,
      filho: filhoAtual || filho,
    };
  }

  async function processarEfeitoLicenca(pedido, filho) {
    if (typeof modoRepublicaAtivo !== 'function' ||
        typeof registrarLicencasAdocao !== 'function') {
      return { licencas: [], licencasVerificadas: false, erroEfeitoSecundario: null };
    }

    try {
      if (!(await modoRepublicaAtivo(pedido.idGrupo))) {
        return { licencas: [], licencasVerificadas: true, erroEfeitoSecundario: null };
      }
      const licencas = await registrarLicencasAdocao(
        pedido.idGrupo,
        [pedido.solicitanteId, pedido.parceiroId],
        filho
      );
      return {
        licencas: Array.isArray(licencas) ? licencas : [],
        licencasVerificadas: true,
        erroEfeitoSecundario: null,
      };
    } catch (erro) {
      return {
        licencas: [],
        licencasVerificadas: true,
        erroEfeitoSecundario: {
          code: erro?.code || 'LICENCA_PARENTAL_FALHOU',
          message: String(erro?.message || erro).slice(0, 300),
        },
      };
    }
  }

  async function finalizarPedido(pedido, casal) {
    const resultado = await capacidadeService.executarComNucleo({
      idGrupo: pedido.idGrupo,
      identidadesA: casal.identidadesA,
      identidadesB: casal.identidadesB,
      operacao: async nucleo => {
        const agora = converterData(now(), 'now');

        // Recupera uma criação anterior antes de contar ou tentar criar outra.
        const existenteDoPedido = await filhoRepository.buscarPorSolicitacao({
          idGrupo: pedido.idGrupo,
          solicitacaoId: pedido._id,
          lean: false,
        });
        if (existenteDoPedido) {
          const reconciliada = await marcarAceita(pedido, existenteDoPedido, agora);
          return { ...reconciliada, recuperada: true };
        }

        if (!pedido.expiresAt || converterData(pedido.expiresAt, 'expiresAt') <= agora) {
          await expirarPedido(pedido, 'processando', agora, { aguardandoAdotado: false });
          return { status: 'pedido_expirado', pedido };
        }

        if (pedido.adotadoUsuarioId) {
          const idsAdotado = await resolverAliases(pedido.adotadoUsuarioId);
          const pessoaJaAdotada = await filhoRepository.buscarPessoaAdotada({
            idGrupo: pedido.idGrupo,
            identidades: idsAdotado,
            excluirSolicitacaoId: pedido._id,
            lean: true,
          });
          if (pessoaJaAdotada) return cancelarPorRegra(pedido, 'pessoa_ja_adotada');
        }

        const totalFilhos = await filhoRepository.contarPorCasal({
          idGrupo: pedido.idGrupo,
          identidadesA: nucleo.identidadesA,
          identidadesB: nucleo.identidadesB,
        });
        if (totalFilhos >= REGRAS_FAMILIA.MAX_FILHOS_POR_CASAL) {
          return cancelarPorRegra(pedido, 'limite_atingido');
        }

        const dadosFilho = criarDocumentoFilhoAdotivo(pedido, agora);
        let filho;
        try {
          filho = await filhoRepository.criar(dadosFilho);
        } catch (erro) {
          if (erro?.code !== 11000) throw erro;
          filho = await filhoRepository.buscarPorSolicitacao({
            idGrupo: pedido.idGrupo,
            solicitacaoId: pedido._id,
            lean: false,
          });
          if (!filho) {
            if (pedido.adotadoUsuarioId) {
              const idsAdotado = await resolverAliases(pedido.adotadoUsuarioId);
              const outraFamilia = await filhoRepository.buscarPessoaAdotada({
                idGrupo: pedido.idGrupo,
                identidades: idsAdotado,
                excluirSolicitacaoId: pedido._id,
                lean: true,
              });
              if (outraFamilia) return cancelarPorRegra(pedido, 'pessoa_ja_adotada');
            }
            throw erro;
          }
        }

        return marcarAceita(pedido, filho, agora);
      },
    });

    if (resultado.status !== 'adocao_concluida') return resultado;

    // Licença parental é um efeito externo posterior, fora da trava do núcleo.
    const efeitoLicenca = await processarEfeitoLicenca(pedido, resultado.filho);
    return { ...resultado, ...efeitoLicenca };
  }

  async function restaurarPedidoAposFalha(pedido, origem) {
    if (origem === 'pessoa_adotada') {
      await transicionar({
        pedido,
        estadoEsperado: 'processando',
        estadoNovo: 'processando',
        agora: converterData(now(), 'now'),
        restricoes: { aguardandoAdotado: false },
        campos: { aguardandoAdotado: true, processamentoEm: null },
      }).catch(() => null);
      return;
    }

    await transicionar({
      pedido,
      estadoEsperado: 'processando',
      estadoNovo: 'pendente',
      agora: converterData(now(), 'now'),
      restricoes: { aguardandoAdotado: false },
      campos: { aguardandoAdotado: false, processamentoEm: null },
    }).catch(() => null);
  }

  return Object.freeze({
    transicionar,
    expirarPedido,
    cancelarPorRegra,
    marcarAceita,
    finalizarPedido,
    restaurarPedidoAposFalha,
  });
}

module.exports = {
  criarOperacoesAdocao,
};
