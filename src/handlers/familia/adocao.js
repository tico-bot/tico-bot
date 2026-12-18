'use strict';

const { criarContextoParticipantesGrupo } = require('./grupo');
const {
  obterTextoMensagem,
  extrairArgumentos,
  obterMencoesMensagem,
  comandoDoGrupo,
} = require('./contexto');

function criarHandlerAdocao(dependencias = {}) {
  const servico = dependencias.adocaoService;
  const enviar = dependencias.enviarMensagemTico;
  const obterRelacionamentos = dependencias.obterRelacionamentos || (() => new Map());
  const criarContextoGrupo = dependencias.criarContextoGrupo || criarContextoParticipantesGrupo;

  if (!servico || typeof servico.criarSolicitacao !== 'function' ||
      typeof servico.aprovarResponsavel !== 'function' ||
      typeof servico.responderAdotado !== 'function' ||
      typeof servico.cancelarOuRecusar !== 'function' ||
      typeof enviar !== 'function') {
    throw new TypeError('HandlerAdocao precisa do service e do sender central.');
  }

  async function responder(sock, jid, msg, texto, mentions = []) {
    return enviar(sock, jid, {
      text: texto,
      ...(mentions.length ? { mentions: [...new Set(mentions.filter(Boolean))] } : {}),
    }, { quoted: msg });
  }

  async function responderConvite(sock, msg, jid, grupoContext, acao, opcao) {
    const resultadoPessoa = await servico.responderAdotado({
      idGrupo: jid,
      msg,
      grupoContext,
      acao,
      opcao,
    });

    if (resultadoPessoa.status !== 'nenhum_pedido_pendente') {
      return resultadoPessoa;
    }
    if (acao === 'aceitar') {
      return servico.aprovarResponsavel({
        idGrupo: jid,
        msg,
        relacionamentos: obterRelacionamentos(),
        grupoContext,
      });
    }
    return servico.cancelarOuRecusar({
      idGrupo: jid,
      msg,
      relacionamentos: obterRelacionamentos(),
      grupoContext,
      acao: 'recusar',
    });
  }

  async function handleAdotarFilho(sock, msg, jid, caption = '') {
    try {
      if (!String(jid || '').endsWith('@g.us')) {
        return responder(sock, jid, msg,
          '👨‍👩‍👧 O processo de adoção deve ser iniciado e confirmado no grupo do casal.');
      }

      const texto = String(caption || obterTextoMensagem(msg)).trim();
      const argumentos = extrairArgumentos(texto, 'adotarfilho');
      const partes = argumentos.split(/\s+/u).filter(Boolean);
      const acao = ['aceitar', 'recusar', 'cancelar'].includes(String(partes[0] || '').toLowerCase())
        ? String(partes[0]).toLowerCase()
        : '';
      const opcao = acao ? partes.slice(1).join(' ').trim() : '';
      const relacionamentos = obterRelacionamentos();
      const grupoContext = await criarContextoGrupo(sock, jid);

      if (acao === 'aceitar' || acao === 'recusar') {
        const resultado = await responderConvite(
          sock, msg, jid, grupoContext, acao, opcao
        );
        return responder(sock, jid, msg, mensagensAdocao(resultado, msg),
          resultado.pedido
            ? [resultado.pedido.solicitanteId, resultado.pedido.parceiroId, resultado.pedido.adotadoUsuarioId]
            : []);
      }

      if (acao === 'cancelar') {
        const resultado = await servico.cancelarOuRecusar({
          idGrupo: jid,
          msg,
          relacionamentos,
          grupoContext,
          acao,
        });
        return responder(sock, jid, msg, mensagensAdocao(resultado, msg), [
          resultado.pedido?.solicitanteId,
          resultado.pedido?.parceiroId,
        ]);
      }

      const mencoes = obterMencoesMensagem(msg);
      let pessoaAdotada = null;
      if (mencoes.length) {
        if (mencoes.length !== 1) {
          return responder(sock, jid, msg,
            '⚠️ Marque exactamente uma pessoa para iniciar uma adoção real.');
        }
        const id = await grupoContext.resolverJidMencao(mencoes[0]);
        if (!id) {
          return responder(sock, jid, msg,
            '⚠️ Não consegui confirmar a pessoa marcada na lista actual do grupo.');
        }
        const nome = await grupoContext.obterNomeParticipante(id) ||
          String(id).split('@')[0];
        pessoaAdotada = { id, nome };
      }

      const resultado = await servico.criarSolicitacao({
        idGrupo: jid,
        msg,
        relacionamentos,
        grupoContext,
        nome: argumentos,
        pessoaAdotada,
      });

      if (resultado.status === 'pedido_criado') {
        const pedido = resultado.pedido;
        const pessoa = pedido.adotadoUsuarioId;
        const crianca = pessoa
          ? '🧑 Pessoa marcada: @' + String(pessoa).split('@')[0] + '\n'
          : '👶 Criança: *' + pedido.nome + '* (' + pedido.sexo + ')\n';
        let mensagem = '🏡 *ADOÇÃO SOLICITADA*\n\n' + crianca +
          '⌛ Prazo para concluir: *15 minutos*.\n\n' +
          '@' + String(pedido.parceiroId).split('@')[0] +
          ', aprove com *' + comandoDoGrupo(msg, 'adotarfilho', 'aceitar') +
          '* ou recuse com *' + comandoDoGrupo(msg, 'adotarfilho', 'recusar') + '*.\n\n' +
          'Quem iniciou o pedido pode cancelar com *' +
          comandoDoGrupo(msg, 'adotarfilho', 'cancelar') + '*.';
        if (pessoa) {
          mensagem += '\nDepois da aprovação do casal, @' + String(pessoa).split('@')[0] +
            ' poderá aceitar ou recusar o convite usando o mesmo comando.';
        }
        return responder(sock, jid, msg, mensagem,
          [pedido.solicitanteId, pedido.parceiroId, pessoa]);
      }
      return responder(sock, jid, msg, mensagensAdocao(resultado, msg), [
        resultado.pedido?.solicitanteId,
        resultado.pedido?.parceiroId,
        resultado.pedido?.adotadoUsuarioId,
      ]);
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Adoção]', erro?.stack || erro?.message || erro);
      const texto = erro?.code === 'NOME_ADOCAO_INVALIDO'
        ? erro.message
        : '⚠️ Não foi possível processar a adoção agora. Tente novamente.';
      return responder(sock, jid, msg, texto).catch(() => {});
    }
  }

  return Object.freeze({ handleAdotarFilho });
}

function mensagensAdocao(resultado) {
  const status = resultado?.status;
  const mapa = {
    relacionamento_necessario: '❌ Para adotar, os dois responsáveis precisam de um relacionamento activo registado neste grupo.',
    participante_nao_autorizado: '❌ Apenas um dos responsáveis pode iniciar ou gerir este pedido.',
    responsaveis_fora_grupo: '❌ Os dois responsáveis precisam continuar no grupo para iniciar esta adoção.',
    pessoa_marcada_invalida: '⚠️ Não consegui identificar a pessoa marcada.',
    pessoa_fora_grupo: '⚠️ A pessoa marcada ou um dos responsáveis já não está no grupo.',
    responsavel_marcado: '⚠️ Não pode marcar um dos próprios responsáveis como pessoa adoptada.',
    pessoa_ja_adotada: '⚠️ Esta pessoa já pertence a uma família adoptiva neste grupo.',
    pedido_existente: '⏳ Já existe um pedido de adoção em andamento para este casal.',
    pedido_nao_encontrado: 'ℹ️ Não existe um pedido de adoção activo deste casal.',
    pedido_de_outro_casal: '❌ Este pedido não pertence ao relacionamento actual.',
    acao_nao_autorizada: '❌ Você não tem autorização para alterar este pedido.',
    somente_convidado_pode_aceitar: '❌ Apenas o responsável convidado pode aceitar este pedido.',
    aguardando_adotado: '⏳ O casal já aprovou. Agora falta a confirmação da pessoa marcada.',
    pedido_expirado: '⌛ Este pedido de adoção expirou.',
    pedido_alterado: '⏳ O pedido mudou de estado antes da operação. Consulte novamente.',
    pedido_indisponivel: '❌ Este pedido já foi recusado, cancelado ou expirou.',
    pedidos_expirados: '⌛ Os convites de adoção recebidos neste grupo expiraram.',
    nenhum_pedido_pendente: 'ℹ️ Não existe pedido pendente para a sua identidade neste grupo.',
    pessoa_nao_autorizada: '❌ Apenas a pessoa marcada pode responder a este convite.',
    participante_nao_identificado: '⚠️ Não consegui identificar o participante.',
    confirmacao_pendente: '⏳ O filho foi criado; a confirmação do pedido ainda está pendente de reconciliação.',
    processando: '⏳ Esta adoção já está a ser processada. Aguarde a confirmação.',
    cancelada: '🛑 Pedido de adoção cancelado.',
    recusada: '📩 O pedido de adoção foi recusado. Nenhuma criança foi registada.',
    grupo_invalido: '❌ A resposta precisa ser enviada no grupo original.',
  };

  if (status === 'adocao_concluida') {
    const nome = resultado.filho?.nome || resultado.pedido?.nome || 'a criança';
    let texto = '🏡 *ADOÇÃO CONFIRMADA!*\n\n' + nome +
      ' passou a fazer parte da família.';
    if (resultado.erroEfeitoSecundario) {
      texto += '\n\n⚠️ A adoção foi confirmada, mas houve uma falha ao registar a licença parental.';
    } else if (resultado.licencas?.length) {
      texto += '\n\n👶 ' + resultado.licencas.length +
        ' responsável(is) recebeu(ram) licença parental.';
    }
    return texto;
  }
  if (status === 'cancelada' && resultado.motivo === 'limite_atingido') {
    return '❌ O casal já atingiu o limite de três filhos. O pedido foi cancelado.';
  }
  if (status === 'cancelada' && resultado.motivo === 'pessoa_ja_adotada') {
    return '⚠️ A pessoa marcada já pertence a uma família adoptiva neste grupo. O pedido foi cancelado.';
  }
  if (status === 'cancelada' && resultado.motivo === 'responsavel_fora_grupo') {
    return '⚠️ Um dos responsáveis saiu do grupo. O pedido foi cancelado.';
  }
  if (status === 'pedido_criado') return '🏡 O pedido de adoção foi criado.';
  return mapa[status] || '⚠️ Não foi possível concluir a adoção.';
}

module.exports = { criarHandlerAdocao, mensagensAdocao };
