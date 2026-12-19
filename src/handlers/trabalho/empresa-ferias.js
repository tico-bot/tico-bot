'use strict';

const repository = require('../../repositories/trabalho');
const { formatarDataHora } = require('../../utils/config/tempo');
const {
  obterMensagemRespondida,
  obterIdMensagemEnvio,
  responder,
  formatarPrata,
  resolveDisplayName,
  services,
} = require('./helpers');

function normalizarDecisao(valor) {
  const decisao = String(valor || '').trim().toLowerCase();
  if (['sim', 'aprovar', 'aceitar'].includes(decisao)) return 'aprovar';
  if (['nao', 'não', 'recusar'].includes(decisao)) return 'recusar';
  return null;
}

async function listarPedidos(sock, msg, idGrupo, empresa) {
  const pedidos = await services.ferias.listarPendentesEmpresa(idGrupo, empresa._id);
  if (!pedidos.length) {
    return responder(sock, msg, idGrupo, 'Solicitações de férias', [
      'Sua empresa não possui pedidos de férias pendentes.',
      'O funcionário solicita com /ferias pedir <dias>.',
    ]);
  }

  for (const pedido of pedidos) {
    const nome = await resolveDisplayName(pedido.funcionarioJid, sock, {}, {
      candidateJids: pedido.funcionarioAliases,
      fallback: 'Funcionário',
    });
    const envio = await responder(sock, msg, idGrupo, 'Pedido de férias', [
      '👤 Funcionário: *' + nome + '*',
      '📅 Período solicitado: *' + pedido.dias + ' dia(s)*',
      '🏢 Empresa: *' + (pedido.empresaNome || empresa.nome) + '*',
      '',
      'Responda a esta mensagem com */empresa ferias sim* para aprovar ou */empresa ferias nao* para recusar.',
    ], { mentions: [pedido.funcionarioJid] });
    const mensagemId = obterIdMensagemEnvio(envio);
    if (mensagemId) {
      await repository.registrarMensagemAfastamento(idGrupo, pedido._id, mensagemId);
    }
  }
}

async function decidirPedido(sock, msg, idGrupo, empresa, autor, detalhe) {
  const [primeiro, segundo] = String(detalhe || '').trim().split(/\s+/).filter(Boolean);
  let codigo = primeiro;
  let decisao = normalizarDecisao(segundo);

  if (!decisao && normalizarDecisao(primeiro)) {
    const mensagemId = obterMensagemRespondida(msg);
    if (!mensagemId) {
      return responder(sock, msg, idGrupo, 'Decidir férias', [
        'Responda à mensagem do pedido enviada pelo Tico.',
        'Use /empresa ferias sim para aprovar ou /empresa ferias nao para recusar.',
      ]);
    }
    const pedidoCitado = await repository.buscarAfastamentoPorMensagem(idGrupo, mensagemId);
    if (!pedidoCitado || String(pedidoCitado.empresaId) !== String(empresa._id)) {
      return responder(sock, msg, idGrupo, 'Pedido não encontrado', [
        'A mensagem respondida não corresponde a um pedido pendente desta empresa.',
        'Consulte novamente com /empresa ferias.',
      ]);
    }
    codigo = pedidoCitado.codigo;
    decisao = normalizarDecisao(primeiro);
  }

  if (!codigo || !decisao) {
    return responder(sock, msg, idGrupo, 'Decidir férias', [
      'Responda ao pedido com /empresa ferias sim ou /empresa ferias nao.',
    ]);
  }

  const pedido = await services.ferias.decidir({
    idGrupo,
    empresa,
    empregadorAliases: autor.aliases,
    empregadorJid: autor.jid,
    codigo,
    decisao,
  });
  const aprovado = pedido.status === 'aprovado';
  return responder(sock, msg, idGrupo, aprovado ? 'Férias aprovadas' : 'Férias recusadas', [
    'Funcionário: *' + pedido.funcionarioJid + '*',
    'Dias solicitados: *' + pedido.dias + '*',
    aprovado
      ? 'Início: *' + formatarDataHora(pedido.inicio) + '*\nFim: *' + formatarDataHora(pedido.fim) +
        '*\nPagamento bruto: *' + formatarPrata(pedido.valorBruto) + '*\nLíquido: *' + formatarPrata(pedido.valorLiquido) + '*'
      : 'A solicitação foi recusada. Nenhum dia foi descontado do saldo.',
  ], { mentions: [pedido.funcionarioJid] });
}

async function handleEmpresaFerias({ sock, msg, idGrupo, empresa, autor, detalhe }) {
  const argumento = String(detalhe || '').trim();
  if (!argumento) return listarPedidos(sock, msg, idGrupo, empresa);
  return decidirPedido(sock, msg, idGrupo, empresa, autor, argumento);
}

module.exports = { handleEmpresaFerias };
