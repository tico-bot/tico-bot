'use strict';

const {
  removerPrefixo,
  resolverAutor,
  responder,
  formatarPrata,
  mensagemErro,
  services,
} = require('./helpers');
const { formatarDataHora } = require('../../utils/config/tempo');

async function handleFerias(sock, msg, idGrupo, caption) {
  try {
    const autor = await resolverAutor(msg);
    const argumentos = removerPrefixo(caption, 'ferias');
    const [acao = '', valor] = argumentos.split(/\s+/);

    if (['pedir', 'solicitar'].includes(acao.toLowerCase())) {
      const resultado = await services.ferias.solicitar({
        idGrupo,
        funcionarioJid: autor.jid,
        funcionarioAliases: autor.aliases,
        dias: Number(valor),
      });
      if (resultado.automatico) {
        return responder(sock, msg, idGrupo, 'Férias aprovadas', [
          'A empresa do sistema *' + resultado.contrato.empresaNome + '* aprovou automaticamente seu pedido.',
          '📅 Período: *' + resultado.afastamento.dias + ' dia(s)*.',
          '💰 Pagamento bruto: *' + formatarPrata(resultado.afastamento.valorBruto) + '*.',
          'O afastamento já está ativo e o registro de ponto fica bloqueado até o retorno.',
        ]);
      }
      return responder(sock, msg, idGrupo, 'Solicitação de férias', [
        'Sua solicitação foi enviada à empresa *' + resultado.contrato.empresaNome + '*.',
        '📅 Período solicitado: *' + resultado.afastamento.dias + ' dia(s)*.',
        'Saldo após aprovação: *' +
          Math.max(0, resultado.diasDisponiveis - resultado.afastamento.dias) + ' dia(s)*.',
        '',
        'A empresa verá seu pedido em /empresa ferias e decidirá respondendo à mensagem enviada pelo Tico.',
        'Os dias e a remuneração só são processados quando a empresa aprova.',
      ]);
    }

    const resumo = await services.ferias.obterResumo(idGrupo, autor.aliases);
    const linhas = [
      '🏢 Empresa: *' + resumo.contrato.empresaNome + '*',
      '💼 Cargo: *' + resumo.contrato.cargo + '*',
      '🏖️ Dias disponíveis: *' + resumo.diasDisponiveis + '*',
      '📈 Regra do Tico CLT: *1 dia a cada 30 turnos concluídos*.',
      'Use /ferias pedir <dias> para enviar um pedido à empresa.',
    ];
    if (resumo.ultimoAfastamento) {
      const pedido = resumo.ultimoAfastamento;
      linhas.push(
        '',
        'Última solicitação de férias:',
        'Situação: *' + pedido.status + '*',
        'Dias: *' + pedido.dias + '*',
      );
      if (pedido.inicio) linhas.push('Início: *' + formatarDataHora(pedido.inicio) + '*');
      if (pedido.fim) linhas.push('Fim: *' + formatarDataHora(pedido.fim) + '*');
    }
    return responder(sock, msg, idGrupo, 'Férias e afastamentos', linhas);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Férias e afastamentos', [mensagemErro(erro)]);
  }
}

module.exports = { handleFerias };
