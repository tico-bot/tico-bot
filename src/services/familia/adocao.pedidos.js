'use strict';

const { REGRAS_FAMILIA } = require('./config');
const {
  gerarDadosCriancaAdocao,
  criarDadosPessoaAdotada,
} = require('./adocao.dados');

function converterData(valor, campo) {
  const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(data.getTime())) {
    throw new TypeError(campo + ' precisa ser uma data válida.');
  }
  return data;
}

function criarPedidosAdocao(dependencias = {}) {
  const contextoAdocao = dependencias.contextoAdocao;
  const adocaoRepository = dependencias.adocaoRepository;
  const filhoRepository = dependencias.filhoRepository;
  const identidade = dependencias.identidade;
  const operacoes = dependencias.operacoes;
  const now = dependencias.now || (() => new Date());
  const random = dependencias.random || Math.random;
  const gerarCodigo = dependencias.gerarCodigo;

  for (const [nome, funcao] of Object.entries({
    obterContextoCasal: contextoAdocao?.obterContextoCasal,
    resolverAliases: contextoAdocao?.resolverAliases,
    buscarPedidoAtivo: adocaoRepository?.buscarPedidoAtivoDoCasal,
    criarPedido: adocaoRepository?.criar,
    buscarPessoaAdotada: filhoRepository?.buscarPessoaAdotada,
    transicionar: operacoes?.transicionar,
    expirarPedido: operacoes?.expirarPedido,
  })) {
    if (typeof funcao !== 'function') {
      throw new TypeError('PedidosAdocao precisa da dependência ' + nome + '.');
    }
  }

  async function criarSolicitacao({
    idGrupo,
    msg,
    relacionamentos,
    grupoContext,
    nome = '',
    pessoaAdotada = null,
  } = {}) {
    const contexto = await contextoAdocao.obterContextoCasal({
      idGrupo,
      msg,
      relacionamentos,
      grupoContext,
    });
    if (contexto.status) return contexto;

    let dadosCrianca;
    if (pessoaAdotada) {
      const idResolvido = contexto.grupoContext.resolverJidMencao
        ? await contexto.grupoContext.resolverJidMencao(pessoaAdotada.id)
        : pessoaAdotada.id;
      if (contexto.grupoContext.resolverJidMencao && !idResolvido) {
        return { status: 'pessoa_fora_grupo' };
      }
      const idMencao = idResolvido || pessoaAdotada.id;
      const idMarcado = identidade.normalizarListaJids([idMencao])[0];
      if (!idMarcado) return { status: 'pessoa_marcada_invalida' };

      const idsMarcado = await contextoAdocao.resolverAliases(idMarcado);
      if (identidade.identidadesSeSobrepoem(idsMarcado, contexto.casal.identidadesA) ||
          identidade.identidadesSeSobrepoem(idsMarcado, contexto.casal.identidadesB)) {
        return { status: 'responsavel_marcado' };
      }
      if (!(await contexto.grupoContext.estaNoGrupo(idMarcado))) {
        return { status: 'pessoa_fora_grupo' };
      }

      const jaAdotada = await filhoRepository.buscarPessoaAdotada({
        idGrupo,
        identidades: idsMarcado,
        lean: true,
      });
      if (jaAdotada) return { status: 'pessoa_ja_adotada', filho: jaAdotada };

      dadosCrianca = criarDadosPessoaAdotada({
        id: idMarcado,
        nome: pessoaAdotada.nome,
      });
    } else {
      dadosCrianca = gerarDadosCriancaAdocao({ nome, random });
    }

    const pedidoAtivo = await adocaoRepository.buscarPedidoAtivoDoCasal({
      idGrupo,
      chaveCasal: contexto.chaveCasal,
      identidadesA: contexto.casal.identidadesA,
      identidadesB: contexto.casal.identidadesB,
      lean: false,
    });
    if (pedidoAtivo) return { status: 'pedido_existente', pedido: pedidoAtivo };

    const agora = converterData(now(), 'now');
    const base = {
      idGrupo,
      solicitanteId: contexto.idAtor,
      parceiroId: contexto.idParceiro,
      ...(dadosCrianca.adotadoUsuarioId
        ? { adotadoUsuarioId: dadosCrianca.adotadoUsuarioId }
        : {}),
      chaveCasal: contexto.chaveCasal,
      nome: dadosCrianca.nome,
      sexo: dadosCrianca.sexo,
      personalidade: dadosCrianca.personalidade,
      status: 'pendente',
      aguardandoAdotado: false,
      expiresAt: new Date(agora.getTime() + REGRAS_FAMILIA.PRAZO_ADOCAO_MS),
    };

    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const pedido = await adocaoRepository.criar({
          ...base,
          codigo: String(gerarCodigo()).toUpperCase(),
        });
        return { status: 'pedido_criado', pedido };
      } catch (erro) {
        if (erro?.code !== 11000) throw erro;
        const existente = await adocaoRepository.buscarPedidoAtivoDoCasal({
          idGrupo,
          chaveCasal: contexto.chaveCasal,
          identidadesA: contexto.casal.identidadesA,
          identidadesB: contexto.casal.identidadesB,
          lean: false,
        });
        if (existente) return { status: 'pedido_existente', pedido: existente };
        if (tentativa === 2) throw erro;
      }
    }

    return { status: 'falha_criar_pedido' };
  }

  async function cancelarOuRecusar({
    idGrupo,
    msg,
    relacionamentos,
    grupoContext,
    acao,
  } = {}) {
    if (!['cancelar', 'recusar'].includes(acao)) {
      throw new TypeError('A ação precisa ser cancelar ou recusar.');
    }
    const contexto = await contextoAdocao.obterContextoCasal({
      idGrupo, msg, relacionamentos, grupoContext,
    });
    if (contexto.status) return contexto;

    const pedido = await adocaoRepository.buscarPedidoAtivoDoCasal({
      idGrupo,
      chaveCasal: contexto.chaveCasal,
      identidadesA: contexto.casal.identidadesA,
      identidadesB: contexto.casal.identidadesB,
      lean: false,
    });
    if (!pedido) return { status: 'pedido_nao_encontrado' };
    if (!(await contextoAdocao.verificarPedidoPertenceAoCasal(pedido, contexto.casal))) {
      return { status: 'pedido_de_outro_casal' };
    }

    const papel = contextoAdocao.identificarPapelNoPedido(pedido, contexto);
    const podeCancelar = acao === 'cancelar' && papel === 'solicitante' &&
      (pedido.status === 'pendente' ||
       (pedido.status === 'processando' && pedido.aguardandoAdotado));
    const podeRecusar = acao === 'recusar' && papel === 'convidado' &&
      pedido.status === 'pendente';
    if (!podeCancelar && !podeRecusar) {
      return { status: 'acao_nao_autorizada', pedido };
    }

    const agora = converterData(now(), 'now');
    if (!pedido.expiresAt || converterData(pedido.expiresAt, 'expiresAt') <= agora) {
      await operacoes.expirarPedido(
        pedido,
        pedido.status,
        agora,
        pedido.status === 'processando' ? { aguardandoAdotado: true } : {}
      );
      return { status: 'pedido_expirado', pedido };
    }

    const atualizado = await operacoes.transicionar({
      pedido,
      estadoEsperado: pedido.status,
      estadoNovo: acao === 'cancelar' ? 'cancelada' : 'recusada',
      agora,
      restricoes: {
        expiresAt: { $gt: agora },
        ...(pedido.status === 'processando' ? { aguardandoAdotado: true } : {}),
      },
      campos: { aguardandoAdotado: false, processamentoEm: null },
    });
    return atualizado
      ? { status: acao === 'cancelar' ? 'cancelada' : 'recusada', pedido: atualizado }
      : { status: 'pedido_alterado', pedido };
  }

  return Object.freeze({
    criarSolicitacao,
    cancelarOuRecusar,
  });
}

module.exports = {
  criarPedidosAdocao,
};
