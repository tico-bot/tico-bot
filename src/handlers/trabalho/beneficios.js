'use strict';

const {
  resolverAutor,
  responder,
  mensagemErro,
  services,
} = require('./helpers');

async function handleBeneficios(sock, msg, idGrupo) {
  try {
    const autor = await resolverAutor(msg);
    const resultado = await services.beneficios.listarDoFuncionario(idGrupo, autor.aliases);
    const decimo = services.decimoTerceiro.obterResumo(resultado.contrato);
    const linhas = [
      '🏢 Empresa: *' + resultado.contrato.empresaNome + '*',
      '💼 Cargo: *' + resultado.contrato.cargo + '*',
      '',
      '🎁 *Benefícios recorrentes*',
    ];

    if (!resultado.beneficios.length) {
      linhas.push('Você não possui benefícios recorrentes ativos.');
    } else {
      for (const beneficio of resultado.beneficios) {
        linhas.push(
          '• *' + beneficio.nome + '* — ' + beneficio.valor + ' Pratas',
          '  Próximo pagamento: após o turno #' + beneficio.proximoPagamentoTurno,
          '  Pagamentos realizados: ' + beneficio.pagamentosRealizados,
        );
      }
    }

    linhas.push(
      '',
      '🎄 *13.º salário*',
      'Turnos acumulados: *' + decimo.turnosAcumulados + '/' +
        services.decimoTerceiro.TURNOS_POR_ANO + '*',
      'Estimativa acumulada: *' + decimo.valorEstimado + ' Pratas*',
      decimo.pronto
        ? 'Situação: *disponível para pagamento*'
        : 'Faltam *' + decimo.turnosRestantes + ' turno(s)* para completar o ciclo.',
    );
    return responder(sock, msg, idGrupo, 'Benefícios e 13.º salário', linhas);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Benefícios', [mensagemErro(erro)]);
  }
}

module.exports = { handleBeneficios };
