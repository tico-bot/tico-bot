'use strict';

const CarteiraGrupo = require('../../models/CarteiraGrupo');
const { CONFIG_TICO_CLT, resolverCargo } = require('../../config/trabalho');
const { formatarData, formatarDataHora } = require('../../utils/config/tempo');
const { resolverAutor, responder, formatarPrata, mensagemErro, services } = require('./helpers');

function formatarHorario(minutos) {
  const hora = String(Math.floor(minutos / 60)).padStart(2, '0');
  const minuto = String(minutos % 60).padStart(2, '0');
  return hora + ':' + minuto;
}

function montarLinhasTurnoEmAndamento(erro) {
  const detalhes = erro?.detalhes || {};
  const jornada = CONFIG_TICO_CLT.jornada;
  const intervaloMs = Number(detalhes.intervaloTurnosMs) || jornada.intervaloTurnosMs;
  const tempoCumpridoMs = Math.max(0, Number(detalhes.tempoComercialMs) || 0);
  const tempoRestanteMs = Math.max(
    0,
    Number(detalhes.tempoRestanteMs) || intervaloMs - tempoCumpridoMs,
  );
  const linhas = [
    '⏳ Seu intervalo entre turnos ainda não terminou.',
  ];

  if (detalhes.empresaNome) linhas.push('🏢 Empresa: *' + detalhes.empresaNome + '*');
  if (detalhes.cargo) linhas.push('💼 Cargo: *' + detalhes.cargo + '*');
  if (Number.isFinite(Number(detalhes.turnosConcluidos))) {
    linhas.push('📋 Turnos concluídos neste contrato: *' + Number(detalhes.turnosConcluidos) + '*');
  }
  if (detalhes.ultimoTrabalho) {
    linhas.push('🕒 Último ponto registrado: *' + formatarDataHora(detalhes.ultimoTrabalho) + '*');
  }

  linhas.push(
    '⏱️ Intervalo obrigatório: *' + services.jornada.formatarDuracao(intervaloMs) + '* de tempo comercial.',
    '✅ Tempo já cumprido: *' + services.jornada.formatarDuracao(tempoCumpridoMs) + '*.',
    '⌛ Tempo restante: *' + services.jornada.formatarDuracao(tempoRestanteMs) + '*.',
    '🗓️ Horário contabilizado: *' +
      formatarHorario(jornada.inicioMinutos) + ' às ' +
      formatarHorario(jornada.fimMinutos) + ' (Brasília).*',
    'ℹ️ O intervalo só avança durante o expediente; fora desse horário, a contagem fica pausada.',
  );
  return linhas;
}

function montarLinhasJustaCausa(erro) {
  const detalhes = erro?.detalhes || {};
  const jornada = CONFIG_TICO_CLT.jornada;
  const intervaloMs = Number(detalhes.intervaloTurnosMs) || jornada.intervaloTurnosMs;
  const toleranciaMs = Number(detalhes.toleranciaMs) || jornada.toleranciaMs;
  const tempoComercialMs = Math.max(0, Number(detalhes.tempoComercialMs) || 0);
  const atrasoMs = Math.max(0, Number(detalhes.atrasoMs) || 0);
  const linhas = [
    '⛔ *CONTRATO ENCERRADO POR JUSTA CAUSA*',
    'Seu atraso atingiu ou ultrapassou o limite permitido.',
  ];

  if (detalhes.empresaNome) linhas.push('🏢 Empresa: *' + detalhes.empresaNome + '*');
  if (detalhes.cargo) linhas.push('💼 Cargo: *' + detalhes.cargo + '*');
  if (Number.isFinite(Number(detalhes.turnosConcluidos))) {
    linhas.push('📋 Turnos concluídos no contrato: *' + Number(detalhes.turnosConcluidos) + '*');
  }
  if (detalhes.ultimoTrabalho) {
    linhas.push('🕒 Último ponto registrado: *' + formatarDataHora(detalhes.ultimoTrabalho) + '*');
  }

  linhas.push(
    '⏱️ Tempo comercial desde o último ponto: *' + services.jornada.formatarDuracao(tempoComercialMs) + '*.',
    '📋 Intervalo obrigatório entre turnos: *' + services.jornada.formatarDuracao(intervaloMs) + '*.',
    '⌛ Tolerância de atraso: *' + services.jornada.formatarDuracao(toleranciaMs) + '*.',
    '📉 Atraso contabilizado: *' + services.jornada.formatarDuracao(atrasoMs) + '*.',
    '🗓️ Jornada considerada: *' +
      formatarHorario(jornada.inicioMinutos) + ' às ' +
      formatarHorario(jornada.fimMinutos) + ' (Brasília).*',
    'ℹ️ A contagem considera apenas o tempo dentro do expediente; fora dele, fica pausada.',
    '🚫 Este registro não gerou pagamento de turno.',
  );

  if (detalhes.encerradoEm) {
    linhas.push('📅 Contrato encerrado em: *' + formatarDataHora(detalhes.encerradoEm) + '*');
  }
  if (detalhes.reservaSalarioLiberada) {
    linhas.push('💰 A reserva salarial do contrato foi liberada para a empresa.');
  }
  return linhas;
}

async function handleWork(sock, msg, idGrupo) {
  try {
    const autor = await resolverAutor(msg);
    const resultado = await services.folha.processarTurno({
      idGrupo,
      funcionarioJid: autor.jid,
      funcionarioAliases: autor.aliases,
    });
    const linhas = [
      '🏢 Empresa: *' + resultado.contrato.empresaNome + '*',
      '💼 Cargo: *' + resultado.contrato.cargo + '*',
      '📋 Turno concluído: *' + resultado.contrato.turnosConcluidos + '*',
      '💰 Salário bruto: *' + formatarPrata(resultado.salarioBruto) + '*',
    ];
    if (resultado.contrato.turnosConcluidos > 0 && resultado.contrato.turnosConcluidos % 30 === 0) {
      linhas.push('🏖️ Você acumulou 1 dia de férias. Consulte /ferias.');
    }
    if (resultado.decimoTerceiro?.pago) {
      linhas.push('🎄 13.º salário pago: *+' + formatarPrata(resultado.decimoTerceiro.valorLiquido) + '* líquido.');
    } else if (resultado.decimoTerceiro?.pendente) {
      linhas.push('🎄 Seu 13.º está pronto, mas aguarda saldo livre no caixa da empresa.');
    }
    for (const beneficio of resultado.beneficios?.pagos || []) {
      linhas.push('🎁 ' + beneficio.nome + ': *+' + formatarPrata(beneficio.valorLiquido) + '* líquido.');
    }
    if (resultado.beneficios?.pendentes?.length) {
      linhas.push('🎁 Há benefício(s) aguardando saldo livre da empresa. Nenhum pagamento foi descartado.');
    }
    if (resultado.atrasoMs > 0) {
      linhas.push('⏱️ Atraso: *' + services.jornada.formatarDuracao(resultado.atrasoMs) + '*');
      linhas.push('📉 Desconto proporcional: *-' + formatarPrata(resultado.descontoAtraso) + '*');
      linhas.push('💼 Salário após desconto: *' + formatarPrata(resultado.salarioBase) + '*');
    }
    linhas.push(
      '🌱 Fundo Bolsa Tico (' +
        CONFIG_TICO_CLT.folha.aliquotaContribuicaoBolsaTico +
        '%): *-' + formatarPrata(resultado.contribuicaoBolsaTico) + '*',
    );
    if (resultado.imposto > 0) {
      linhas.push('🧾 IRPF-Tico: *-' + formatarPrata(resultado.imposto) + '*');
    }
    linhas.push('💵 Salário líquido recebido: *+' + formatarPrata(resultado.salarioLiquido) + '*');
    if (resultado.contrato.empresaOrigem !== 'sistema') {
      linhas.push('💰 Caixa restante da empresa: *' + formatarPrata(resultado.empresa.saldo) + '*');
    }
    return responder(sock, msg, idGrupo, 'Turno concluído', linhas);
  } catch (erro) {
    if (erro?.code === 'TURNO_EM_ANDAMENTO') {
      return responder(
        sock,
        msg,
        idGrupo,
        'Registro de ponto',
        montarLinhasTurnoEmAndamento(erro),
      );
    }
    if (erro?.code === 'JUSTA_CAUSA_ATRASO') {
      return responder(
        sock,
        msg,
        idGrupo,
        'Registro de ponto',
        montarLinhasJustaCausa(erro),
      );
    }
    const linhasErro = [mensagemErro(erro)];
    if (erro?.code === 'SEM_CONTRATO_ATIVO') {
      linhasErro.push('Use /empregos para procurar oportunidades de trabalho.');
    }
    return responder(sock, msg, idGrupo, 'Registro de ponto', linhasErro);
  }
}

async function handleMeuContrato(sock, msg, idGrupo) {
  try {
    const autor = await resolverAutor(msg);
    const contrato = await services.contratos.obterContratoAtivo(idGrupo, autor.aliases);
    if (!contrato) {
      const carteiraLegada = await CarteiraGrupo.findOne({
        idGrupo,
        idWhatsApp: { $in: autor.aliases },
      }).select('empregoAtual totalTrabalhosComSucesso ultimoTrabalho').lean();
      const cargoLegado = resolverCargo(carteiraLegada?.empregoAtual);
      if (cargoLegado) {
        return responder(sock, msg, idGrupo, 'Registro antigo de emprego', [
          '📚 Cargo histórico: *' + cargoLegado.nome + '*',
          '📋 Turnos concluídos no sistema antigo: *' + (carteiraLegada.totalTrabalhosComSucesso || 0) + '*',
          carteiraLegada.ultimoTrabalho
            ? '🕒 Último turno antigo: *' + formatarDataHora(carteiraLegada.ultimoTrabalho) + '*'
            : '🕒 O registro antigo não possui data de trabalho.',
          '',
          'Este registro foi preservado, mas ainda não é um contrato Tico CLT.',
          'Para voltar a trabalhar no novo sistema, receba e aceite uma proposta de empresa.',
          'Consulte o catálogo com /cargos e as propostas com /propostas.',
        ]);
      }
      return responder(sock, msg, idGrupo, 'Meu contrato', [
        'Você não possui um contrato ativo neste grupo.',
      ]);
    }
    return responder(sock, msg, idGrupo, 'Meu contrato', [
      '🏢 Empresa: *' + contrato.empresaNome + '*',
      '💼 Cargo: *' + contrato.cargo + '*',
      '💰 Salário por turno: *' + formatarPrata(contrato.salarioPorTurno) + '*',
      '📅 Admissão: *' + formatarData(contrato.admitidoEm) + '*',
      '📋 Turnos concluídos: *' + contrato.turnosConcluidos + '*',
      '🏖️ Saldo de férias: *' + (contrato.feriasDiasDisponiveis || 0) + ' dia(s)*',
      '🎄 13.º salário: *' + services.decimoTerceiro.obterResumo(contrato).turnosAcumulados + '/360 turnos*',
      '💰 Estimativa acumulada: *' + formatarPrata(services.decimoTerceiro.obterResumo(contrato).valorEstimado) + '*',
      '🎁 Benefícios ativos: consulte /beneficios.',
      '⏱️ Atraso acumulado: *' + services.jornada.formatarDuracao(contrato.totalAtrasoMs || 0) + '*',
      '📉 Descontos acumulados: *' + formatarPrata(contrato.totalDescontos || 0) + '*',
      contrato.ultimoTrabalho
        ? '🕒 Último ponto: *' + formatarDataHora(contrato.ultimoTrabalho) + '*'
        : '🕒 Nenhum turno registrado ainda.',
    ]);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Meu contrato', [mensagemErro(erro)]);
  }
}

async function handleFolha(sock, msg, idGrupo) {
  try {
    const autor = await resolverAutor(msg);
    const pagamentos = await services.folha.listarFolhaFuncionario(
      idGrupo,
      autor.aliases,
      10,
    );
    if (!pagamentos.length) {
      return responder(sock, msg, idGrupo, 'Folha individual', [
        'Você ainda não possui pagamentos registrados pelo Tico CLT neste grupo.',
      ]);
    }

    const linhas = ['Últimos ' + pagamentos.length + ' pagamentos registrados:'];
    for (const pagamento of pagamentos) {
      linhas.push(
        '',
        '🏢 *' + (pagamento.empresaNome || 'Empresa') + '*',
        '💼 Cargo: *' + (pagamento.cargo || 'Não informado') + '*',
        pagamento.tipo === 'ferias'
          ? '🏖️ Férias remuneradas: *' + (pagamento.diasFerias || 0) + ' dia(s)*'
          : pagamento.tipo === 'decimo_terceiro'
            ? '🎄 13.º salário — ciclo #' + (pagamento.cicloPagamento || '-')
            : pagamento.tipo === 'beneficio'
              ? '🎁 Benefício: *' + (pagamento.beneficioNome || pagamento.beneficioTipo || 'recorrente') + '*'
              : '📋 Turno: *#' + (pagamento.turnoNumero || '-') + '*',
        '📅 Data: *' + formatarDataHora(pagamento.createdAt) + '*',
        '💰 Valor bruto: *' + formatarPrata(pagamento.salarioBruto) + '*',
      );
      if (pagamento.atrasoMs > 0) {
        linhas.push('⏱️ Atraso: *' + services.jornada.formatarDuracao(pagamento.atrasoMs) + '*');
        linhas.push('📉 Desconto: *-' + formatarPrata(pagamento.descontoAtraso) + '*');
      }
      linhas.push(pagamento.tipo === 'salario'
        ? '🧾 Base após desconto por atraso: *' + formatarPrata(pagamento.valor) + '*'
        : ['ferias', 'decimo_terceiro', 'beneficio'].includes(pagamento.tipo)
          ? '🧾 Base remunerada: *' + formatarPrata(pagamento.valor) + '*'
          : '🧾 Base após descontos: *' + formatarPrata(pagamento.valor) + '*');
      if (pagamento.contribuicaoBolsaTico > 0) {
        linhas.push(
          '🌱 Fundo Bolsa Tico (' +
            CONFIG_TICO_CLT.folha.aliquotaContribuicaoBolsaTico +
            '%): *-' + formatarPrata(pagamento.contribuicaoBolsaTico) + '*',
        );
      }
      if (pagamento.imposto > 0) {
        linhas.push('🧾 IRPF-Tico: *-' + formatarPrata(pagamento.imposto) + '*');
      }
      linhas.push('💵 Líquido recebido: *+' + formatarPrata(pagamento.salarioLiquido) + '*');
    }
    return responder(sock, msg, idGrupo, 'Folha individual', linhas);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Folha individual', [mensagemErro(erro)]);
  }
}

async function handlePedirDemissao(sock, msg, idGrupo) {
  try {
    const autor = await resolverAutor(msg);
    const contrato = await services.encerramento.pedirDemissao({
      idGrupo,
      funcionarioAliases: autor.aliases,
    });
    return responder(sock, msg, idGrupo, 'Pedido de demissão', [
      'Seu vínculo com *' + contrato.empresaNome + '* foi encerrado.',
      'Cargo: *' + contrato.cargo + '*',
      'A reserva salarial correspondente foi liberada para a empresa.',
    ]);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Pedido de demissão', [mensagemErro(erro)]);
  }
}

module.exports = {
  formatarHorario,
  montarLinhasTurnoEmAndamento,
  montarLinhasJustaCausa,
  handleWork,
  handleMeuContrato,
  handleFolha,
  handlePedirDemissao,
};
