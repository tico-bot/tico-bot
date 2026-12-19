'use strict';

const repository = require('../../repositories/trabalho');
const { handleEmpresaFerias } = require('./empresa-ferias');
const { handleEmpresaBeneficios } = require('./empresa-beneficios');
const {
  removerPrefixo,
  resolverAutor,
  resolverDestinatario,
  obterContextInfo,
  responder,
  formatarPrata,
  mensagemErro,
  obterEmpresaDoAutor,
  resolveDisplayName,
  services,
} = require('./helpers');

async function handleEmpresa(sock, msg, idGrupo, caption) {
  if (!idGrupo?.endsWith('@g.us')) {
    return responder(sock, msg, idGrupo, 'Empresa', [
      'A criação e administração de empresas funciona dentro de grupos.',
    ]);
  }

  try {
    const autor = await resolverAutor(msg);
    const argumentos = removerPrefixo(caption, 'empresa');
    const [acaoRaw = '', ...resto] = argumentos.split(/\s+/);
    const acao = acaoRaw.toLowerCase();
    const detalhe = resto.join(' ').trim();

    if (acao === 'criar') {
      const resultado = await services.empresa.criarEmpresa({
        idGrupo,
        ownerJid: autor.jid,
        ownerAliases: autor.aliases,
        nome: detalhe,
      });
      return responder(sock, msg, idGrupo, 'Empresa criada', [
        '🏢 *' + resultado.empresa.nome + '*',
        'Proprietário: você',
        '🧾 Taxa de abertura: *' + formatarPrata(resultado.taxaAbertura) + '*',
        '🏛️ Taxa encaminhada ao Tesouro do grupo.',
        '💰 Caixa inicial: *0 Pratas*',
        '',
        'Faça um aporte para formar o capital da empresa:',
        '/empresa add 1000',
        '',
        'Depois, envie propostas com /vaga @pessoa | Cargo | Salário | Mensagem.',
      ]);
    }

    const empresa = await obterEmpresaDoAutor(idGrupo, autor);

    if (acao === 'add' || acao === 'aporte' || acao === 'deposito' || acao === 'depositar') {
      const resultado = await services.empresa.aplicarAporte({
        empresa,
        idGrupo,
        ownerJid: autor.jid,
        ownerAliases: autor.aliases,
        valor: Number(detalhe),
      });
      return responder(sock, msg, idGrupo, 'Aporte realizado', [
        'Empresa: *' + empresa.nome + '*',
        'Aporte: *' + formatarPrata(resultado.valor) + '*',
        'Novo caixa: *' + formatarPrata(resultado.empresa.saldo) + '*',
      ]);
    }

    if (acao === 'saque' || acao === 'retirar') {
      const resultado = await services.empresa.retirarDoCaixa({
        empresa,
        idGrupo,
        ownerJid: autor.jid,
        ownerAliases: autor.aliases,
        valor: Number(detalhe),
      });
      return responder(sock, msg, idGrupo, 'Retirada realizada', [
        'Empresa: *' + empresa.nome + '*',
        'Retirada: *' + formatarPrata(resultado.valor) + '*',
        'Saldo restante: *' + formatarPrata(resultado.empresa.saldo) + '*',
      ]);
    }

    if (acao === 'funcionarios' || acao === 'equipe') {
      const contratos = await services.contratos.listarFuncionarios(idGrupo, empresa._id);
      if (!contratos.length) {
        return responder(sock, msg, idGrupo, 'Equipe', [
          'Sua empresa ainda não possui funcionários contratados.',
        ]);
      }
      const linhas = await Promise.all(contratos.map(async (contrato, index) => {
        const nome = await resolveDisplayName(contrato.funcionarioJid, sock, {}, {
          candidateJids: contrato.funcionarioAliases,
          fallback: 'Funcionário',
        });
        return (index + 1) + '. *' + nome + '* — ' + contrato.cargo +
          ' — ' + formatarPrata(contrato.salarioPorTurno) + '/turno';
      }));
      return responder(sock, msg, idGrupo, 'Funcionários de ' + empresa.nome, linhas);
    }

    if (acao === 'propostas') {
      const propostas = await services.contratos.listarPropostasDaEmpresa(idGrupo, empresa._id);
      if (!propostas.length) {
        return responder(sock, msg, idGrupo, 'Propostas enviadas', [
          'Não há propostas pendentes da sua empresa.',
        ]);
      }
      const linhas = await Promise.all(propostas.map(async proposta => {
        const nome = await resolveDisplayName(proposta.candidatoJid, sock, {}, {
          candidateJids: proposta.candidatoAliases,
          fallback: 'Candidato',
        });
        return '• *' + nome + '* — ' + proposta.cargo +
          ' — ' + formatarPrata(proposta.salarioPorTurno) + '/turno';
      }));
      return responder(sock, msg, idGrupo, 'Propostas enviadas', linhas);
    }

    if (acao === 'ferias') {
      return await handleEmpresaFerias({ sock, msg, idGrupo, empresa, autor, detalhe });
    }
    if (acao === '13' || acao === 'decimoterceiro' || acao === '13salario') {
      const contexto = obterContextInfo(msg);
      const temDestinatario = Boolean(contexto?.mentionedJid?.length || contexto?.participant);
      if (!temDestinatario) {
        const pendentes = await services.decimoTerceiro.listarPendentesEmpresa(idGrupo, empresa._id);
        if (!pendentes.length) {
          return responder(sock, msg, idGrupo, '13.º salário', [
            'Nenhum funcionário possui 13.º salário pendente de liquidação nesta empresa.',
            'Contratos ativos liberam o pagamento após 360 turnos; contratos encerrados podem liquidar a parcela proporcional acumulada.',
          ]);
        }
        const linhas = await Promise.all(pendentes.map(async contrato => {
          const nome = await resolveDisplayName(contrato.funcionarioJid, sock, {}, {
            candidateJids: contrato.funcionarioAliases,
            fallback: 'Funcionário',
          });
          return '• *' + nome + '* — ' +
            formatarPrata(services.decimoTerceiro.obterValorPendente(contrato)) +
            '\n  Turnos acumulados: ' + contrato.decimoTerceiroTurnosAcumulados + '/360';
        }));
        linhas.push('', 'Para liquidar, marque o funcionário ou responda à mensagem dele e use /empresa 13.');
        return responder(sock, msg, idGrupo, '13.º salário pendente', linhas);
      }

      const destinatario = await resolverDestinatario(sock, idGrupo, msg);
      const pagamento = await services.decimoTerceiro.pagarParaFuncionario({
        idGrupo,
        empresa,
        empregadorJid: autor.jid,
        empregadorAliases: autor.aliases,
        funcionarioAliases: destinatario.aliases,
      });
      if (pagamento?.pendente) {
        return responder(sock, msg, idGrupo, '13.º salário pendente', [
          'O valor de ' + formatarPrata(pagamento.valor) + ' continua acumulado.',
          'O caixa livre da empresa ainda não permite liquidar esse pagamento.',
          'Nenhum valor foi descontado nem perdido.',
        ]);
      }
      return responder(sock, msg, idGrupo, '13.º salário pago', [
        'Funcionário: *' + destinatario.jid + '*',
        'Bruto: *' + formatarPrata(pagamento.valorBruto) + '*',
        'IRPF-Tico: *-' + formatarPrata(pagamento.imposto) + '*',
        'Líquido: *+' + formatarPrata(pagamento.valorLiquido) + '*',
      ], { mentions: [destinatario.jid] });
    }

    if (acao === 'ben' || [
      'beneficio', 'beneficios', 'beneficiosremover', 'removerbeneficio', 'beneficiosliquidar',
    ].includes(acao)) {
      let operacao = 'listar';
      let detalheBeneficio = detalhe;
      if (acao === 'ben') {
        const partes = detalhe.split('|');
        const primeiro = (partes.shift() || '').trim();
        const [subacao = '', ...argumentos] = primeiro.split(/\s+/);
        if (['add', 'rm', 'pagar'].includes(subacao.toLowerCase())) {
          operacao = subacao.toLowerCase();
          detalheBeneficio = [argumentos.join(' '), ...partes].join(' | ').trim();
        }
      } else if (acao === 'beneficio') {
        operacao = 'add';
      } else if (acao === 'beneficiosremover' || acao === 'removerbeneficio') {
        operacao = 'rm';
      } else if (acao === 'beneficiosliquidar') {
        operacao = 'pagar';
      }
      return await handleEmpresaBeneficios({
        sock, msg, idGrupo, empresa, autor, operacao, detalhe: detalheBeneficio,
      });
    }

    if (acao === 'demitir') {
      const destinatario = await resolverDestinatario(sock, idGrupo, msg);
      const contrato = await services.encerramento.demitirFuncionario({
        idGrupo,
        empresa,
        empregadorAliases: autor.aliases,
        funcionarioAliases: destinatario.aliases,
        motivo: detalhe.split('|').slice(1).join('|').trim(),
      });
      return responder(sock, msg, idGrupo, 'Desligamento concluído', [
        'O contrato de *' + (await resolveDisplayName(destinatario.jid, sock, {}, { candidateJids: destinatario.aliases, fallback: 'Funcionário' })) + '* foi encerrado.',
        'Empresa: *' + contrato.empresaNome + '*',
        'Cargo: *' + contrato.cargo + '*',
      ], { mentions: [destinatario.jid] });
    }
    if (acao === 'historico' || acao === 'extrato') {
      const lancamentos = await repository.listarLancamentosEmpresa(idGrupo, empresa._id);
      if (!lancamentos.length) {
        return responder(sock, msg, idGrupo, 'Extrato da empresa', [
          'Ainda não há movimentações registradas.',
        ]);
      }
      const linhas = lancamentos.map(item =>
        '• ' + item.tipo.toUpperCase() + ': *' + formatarPrata(item.valor) + '*' +
        '\n  ' + (item.descricao || 'Movimentação empresarial'),
      );
      return responder(sock, msg, idGrupo, 'Extrato da empresa', linhas);
    }

    return responder(sock, msg, idGrupo, 'Painel empresarial', [
      '🏢 *' + empresa.nome + '*',
      empresa.descricao || 'Empresa independente do grupo.',
      '💰 Caixa total: *' + formatarPrata(empresa.saldo) + '*',
      '🔒 Reserva salarial: *' + formatarPrata(empresa.folhaReservada || 0) + '*',
      '💵 Disponível para retirada: *' + formatarPrata(Math.max(0, empresa.saldo - (empresa.folhaReservada || 0))) + '*',
      '',
      'Comandos de administração:',
      '• /empresa add <valor> — adicionar capital',
      '• /empresa saque <valor> — retirar capital',
      '• /empresa equipe — consultar equipe',
      '• /empresa propostas — consultar propostas enviadas',
      '• /empresa extrato — consultar movimentações',
      '• /empresa ferias — consultar pedidos de férias',
      '• /empresa 13 — listar ou liquidar 13.º salário pendente (marque ou responda ao funcionário)',
      '• /empresa ben add @pessoa | categoria | valor',
      '• /empresa ben — consultar benefícios ativos',
      '• /empresa ben rm @pessoa | categoria',
      '• /empresa ben pagar @pessoa',
      '',
      'Envie uma proposta:',
      '/vaga @pessoa | Cargo | 150 | Mensagem',
    ]);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Empresa', [mensagemErro(erro)]);
  }
}

async function handleDemitirFuncionario(sock, msg, idGrupo, caption) {
  try {
    const autor = await resolverAutor(msg);
    const empresa = await obterEmpresaDoAutor(idGrupo, autor);
    const destinatario = await resolverDestinatario(sock, idGrupo, msg);
    const contrato = await services.encerramento.demitirFuncionario({
      idGrupo,
      empresa,
      empregadorAliases: autor.aliases,
      funcionarioAliases: destinatario.aliases,
      motivo: removerPrefixo(caption, 'demitirfuncionario').split('|').slice(1).join('|').trim(),
    });
    const nome = await resolveDisplayName(destinatario.jid, sock, {}, {
      candidateJids: destinatario.aliases,
      fallback: 'Funcionário',
    });
    return responder(sock, msg, idGrupo, 'Desligamento concluído', [
      'O contrato de *' + nome + '* foi encerrado.',
      'Empresa: *' + contrato.empresaNome + '*',
      'Cargo: *' + contrato.cargo + '*',
    ], { mentions: [destinatario.jid] });
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Desligamento', [mensagemErro(erro)]);
  }
}

module.exports = { handleEmpresa, handleDemitirFuncionario };
