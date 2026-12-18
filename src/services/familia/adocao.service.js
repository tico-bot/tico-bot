'use strict';

const {
  selecionarConviteAdocao,
} = require('./adocao.dados');
const identidadePadrao = require('./identidade');
const { criarContextoAdocao } = require('./adocao.contexto');
const { criarOperacoesAdocao } = require('./adocao.operacoes');
const { criarPedidosAdocao } = require('./adocao.pedidos');
const { criarAdocaoRepository } = require('../../repositories/familia/adocao.repository');
const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');
const capacidadePadrao = require('./capacidade.service');

const PRAZO_RECUPERACAO_MS = 2 * 60 * 1000;

function converterData(valor, campo) {
  const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(data.getTime())) {
    throw new TypeError(campo + ' precisa ser uma data válida.');
  }
  return data;
}

function criarAdocaoService(dependencias = {}) {
  const familiaService = dependencias.familiaService;
  const identidade = dependencias.identidade || identidadePadrao;
  const adocaoRepository = dependencias.adocaoRepository || criarAdocaoRepository();
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const capacidadeService = dependencias.capacidadeService || capacidadePadrao;
  const now = dependencias.now || (() => new Date());

  if (!familiaService || typeof familiaService.resolverCasalAtual !== 'function') {
    throw new TypeError('AdocaoService precisa do FamiliaService.');
  }
  if (!identidade ||
      typeof identidade.normalizarListaJids !== 'function' ||
      typeof identidade.resolverIdentidadesRemetente !== 'function' ||
      typeof identidade.resolverIdentidadesJid !== 'function' ||
      typeof identidade.identidadesSeSobrepoem !== 'function') {
    throw new TypeError('AdocaoService precisa do adapter Tico Identity.');
  }
  if (!adocaoRepository ||
      typeof adocaoRepository.buscarPorId !== 'function' ||
      typeof adocaoRepository.buscarPedidoAtivoDoCasal !== 'function' ||
      typeof adocaoRepository.listarConsentimentosPendentes !== 'function') {
    throw new TypeError('AdocaoService precisa de um AdocaoRepository válido.');
  }
  if (!filhoRepository ||
      typeof filhoRepository.buscarPorSolicitacao !== 'function' ||
      typeof filhoRepository.buscarPessoaAdotada !== 'function') {
    throw new TypeError('AdocaoService precisa de um FilhoRepository válido.');
  }
  if (!capacidadeService || typeof capacidadeService.executarComNucleo !== 'function') {
    throw new TypeError('AdocaoService precisa do serviço de capacidade familiar.');
  }

  const contextoAdocao = criarContextoAdocao({ familiaService, identidade });
  const operacoes = criarOperacoesAdocao({
    adocaoRepository,
    filhoRepository,
    capacidadeService,
    resolverAliases: contextoAdocao.resolverAliases,
    identidade,
    now,
    modoRepublicaAtivo: dependencias.modoRepublicaAtivo,
    registrarLicencasAdocao: dependencias.registrarLicencasAdocao,
  });
  const pedidos = criarPedidosAdocao({
    contextoAdocao,
    adocaoRepository,
    filhoRepository,
    identidade,
    operacoes,
    now,
    random: dependencias.random,
    gerarCodigo: dependencias.gerarCodigo
      || (() => require('node:crypto').randomBytes(4).toString('hex').toUpperCase()),
  });

  async function aprovarResponsavel({
    idGrupo,
    msg,
    relacionamentos,
    grupoContext,
  } = {}) {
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
      return { status: 'pedido_de_outro_casal', pedido };
    }
    if (contextoAdocao.identificarPapelNoPedido(pedido, contexto) !== 'convidado') {
      return { status: 'somente_convidado_pode_aceitar', pedido };
    }
    const agora = converterData(now(), 'now');
    if (pedido.status === 'processando' && !pedido.aguardandoAdotado) {
      const existente = await filhoRepository.buscarPorSolicitacao({
        idGrupo,
        solicitacaoId: pedido._id,
        lean: false,
      });
      // Se o Filho já foi salvo, reconciliar antes de aplicar expiração.
      if (existente) return operacoes.finalizarPedido(pedido, contexto.casal);
    }

    if (!pedido.expiresAt || converterData(pedido.expiresAt, 'expiresAt') <= agora) {
      const expiracao = await operacoes.expirarPedido(
        pedido,
        pedido.status,
        agora,
        pedido.status === 'processando'
          ? { aguardandoAdotado: Boolean(pedido.aguardandoAdotado) }
          : {}
      );
      return expiracao
        ? { status: 'pedido_expirado', pedido: expiracao }
        : { status: 'pedido_alterado', pedido };
    }
    if (pedido.status === 'processando' && pedido.aguardandoAdotado) {
      return { status: 'aguardando_adotado', pedido };
    }

    if (pedido.status === 'processando') {

      const inicio = pedido.processamentoEm
        ? converterData(pedido.processamentoEm, 'processamentoEm').getTime()
        : 0;
      if (inicio && agora.getTime() - inicio < PRAZO_RECUPERACAO_MS) {
        return { status: 'processando', pedido };
      }
      if (!pedido.expiresAt || converterData(pedido.expiresAt, 'expiresAt') <= agora) {
        await operacoes.expirarPedido(
          pedido,
          'processando',
          agora,
          { aguardandoAdotado: false }
        );
        return { status: 'pedido_expirado', pedido };
      }

      const retomado = await operacoes.transicionar({
        pedido,
        estadoEsperado: 'processando',
        estadoNovo: 'processando',
        agora,
        restricoes: {
          aguardandoAdotado: false,
          ...(pedido.processamentoEm
            ? { processamentoEm: { $lte: new Date(agora.getTime() - PRAZO_RECUPERACAO_MS) } }
            : { processamentoEm: null }),
        },
        campos: { processamentoEm: agora },
      });
      if (!retomado) return { status: 'processando', pedido };

      try {
        return await operacoes.finalizarPedido(retomado, contexto.casal);
      } catch (erro) {
        await operacoes.restaurarPedidoAposFalha(
          retomado,
          pedido.adotadoUsuarioId ? 'pessoa_adotada' : 'casal'
        );
        throw erro;
      }
    }

    if (pedido.status !== 'pendente') return { status: 'pedido_indisponivel', pedido };

    const reservado = await operacoes.transicionar({
      pedido,
      estadoEsperado: 'pendente',
      estadoNovo: 'processando',
      agora,
      restricoes: { expiresAt: { $gt: agora } },
      campos: { aguardandoAdotado: false, processamentoEm: agora },
    });
    if (!reservado) return { status: 'pedido_alterado', pedido };

    if (pedido.adotadoUsuarioId) {
      const idsAdotado = await contextoAdocao.resolverAliases(pedido.adotadoUsuarioId);
      const jaAdotada = await filhoRepository.buscarPessoaAdotada({
        idGrupo,
        identidades: idsAdotado,
        lean: true,
      });
      if (jaAdotada) return operacoes.cancelarPorRegra(reservado, 'pessoa_ja_adotada');

      if (!(await contexto.grupoContext.estaNoGrupo(pedido.adotadoUsuarioId))) {
        return operacoes.cancelarPorRegra(reservado, 'pessoa_fora_grupo');
      }

      const aguardando = await operacoes.transicionar({
        pedido: reservado,
        estadoEsperado: 'processando',
        estadoNovo: 'processando',
        agora,
        restricoes: { aguardandoAdotado: false },
        campos: { aguardandoAdotado: true, processamentoEm: null },
      });
      return aguardando
        ? { status: 'aguardando_adotado', pedido: aguardando }
        : { status: 'pedido_alterado', pedido: reservado };
    }

    try {
      return await operacoes.finalizarPedido(reservado, contexto.casal);
    } catch (erro) {
      await operacoes.restaurarPedidoAposFalha(reservado, 'casal');
      throw erro;
    }
  }

  async function responderAdotado({
    idGrupo,
    msg,
    grupoContext,
    acao,
    opcao = '',
  } = {}) {
    if (!['aceitar', 'recusar'].includes(acao)) {
      throw new TypeError('A resposta da pessoa adotada precisa ser aceitar ou recusar.');
    }
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      return { status: 'grupo_invalido' };
    }

    const contextoGrupo = contextoAdocao.obterContextoGrupo(grupoContext);
    const identidadesAtor = identidade.normalizarListaJids(
      await identidade.resolverIdentidadesRemetente(msg)
    );
    if (!identidadesAtor.length) return { status: 'participante_nao_identificado' };

    const pedidosPendentes = await adocaoRepository.listarConsentimentosPendentes({
      idGrupo,
      identidades: identidadesAtor,
      lean: false,
    });
    if (!pedidosPendentes.length) return { status: 'nenhum_pedido_pendente' };

    const agora = converterData(now(), 'now');
    const selecao = selecionarConviteAdocao(pedidosPendentes, opcao, agora);
    if (selecao.ambiguo) {
      return { status: 'selecao_necessaria', pedidos: selecao.pedidos };
    }
    if (selecao.invalido) {
      return { status: 'selecao_invalida', pedidos: selecao.pedidos || [] };
    }
    const pedido = selecao.pedido;
    if (!pedido) {
      for (const expirado of pedidosPendentes) {
        if (!expirado.expiresAt || converterData(expirado.expiresAt, 'expiresAt') <= agora) {
          await operacoes.expirarPedido(
            expirado,
            'processando',
            agora,
            { aguardandoAdotado: true }
          );
        }
      }
      return { status: 'pedidos_expirados' };
    }

    const idsAdotado = await contextoAdocao.resolverAliases(pedido.adotadoUsuarioId);
    if (!identidade.identidadesSeSobrepoem(identidadesAtor, idsAdotado)) {
      return { status: 'pessoa_nao_autorizada', pedido };
    }
    if (!(await contextoGrupo.estaNoGrupo(pedido.adotadoUsuarioId))) {
      return { status: 'pessoa_fora_grupo', pedido };
    }

    const [solicitanteNoGrupo, parceiroNoGrupo] = await Promise.all([
      contextoGrupo.estaNoGrupo(pedido.solicitanteId),
      contextoGrupo.estaNoGrupo(pedido.parceiroId),
    ]);
    if (!solicitanteNoGrupo || !parceiroNoGrupo) {
      return operacoes.cancelarPorRegra(
        pedido,
        'responsavel_fora_grupo',
        { aguardandoAdotado: true }
      );
    }

    if (!pedido.expiresAt || converterData(pedido.expiresAt, 'expiresAt') <= agora) {
      await operacoes.expirarPedido(
        pedido,
        'processando',
        agora,
        { aguardandoAdotado: true }
      );
      return { status: 'pedido_expirado', pedido };
    }

    if (acao === 'recusar') {
      const recusado = await operacoes.transicionar({
        pedido,
        estadoEsperado: 'processando',
        estadoNovo: 'recusada',
        agora,
        restricoes: {
          aguardandoAdotado: true,
          expiresAt: { $gt: agora },
        },
        campos: { aguardandoAdotado: false, processamentoEm: null },
      });
      return recusado
        ? { status: 'recusada', pedido: recusado }
        : { status: 'pedido_alterado', pedido };
    }

    const reservado = await operacoes.transicionar({
      pedido,
      estadoEsperado: 'processando',
      estadoNovo: 'processando',
      agora,
      restricoes: {
        aguardandoAdotado: true,
        expiresAt: { $gt: agora },
      },
      campos: { aguardandoAdotado: false, processamentoEm: agora },
    });
    if (!reservado) return { status: 'pedido_alterado', pedido };

    const casal = {
      jidA: pedido.solicitanteId,
      jidB: pedido.parceiroId,
      identidadesA: await contextoAdocao.resolverAliases(pedido.solicitanteId),
      identidadesB: await contextoAdocao.resolverAliases(pedido.parceiroId),
    };
    try {
      return await operacoes.finalizarPedido(reservado, casal);
    } catch (erro) {
      await operacoes.restaurarPedidoAposFalha(reservado, 'pessoa_adotada');
      throw erro;
    }
  }

  return Object.freeze({
    ...pedidos,
    aprovarResponsavel,
    responderAdotado,
  });
}

module.exports = {
  PRAZO_RECUPERACAO_MS,
  criarAdocaoService,
};
