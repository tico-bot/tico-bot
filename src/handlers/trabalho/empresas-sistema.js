'use strict';

const {
  removerPrefixo,
  resolverAutor,
  responder,
  formatarPrata,
  mensagemErro,
  services,
} = require('./helpers');

async function handleEmpregos(sock, msg, idGrupo) {
  try {
    const empresas = await services.empresasSistema.listarEmpresas(idGrupo);
    const linhas = [
      '🏪 *EMPRESAS DO SISTEMA TICO CLT*',
      'Vagas fictícias para o jogo, sem vínculo com as marcas reais.',
      '',
    ];

    for (const empresa of empresas) {
      linhas.push('🏢 *' + empresa.nome + '*');
      linhas.push(empresa.descricao);
      for (const vaga of empresa.vagas) {
        linhas.push(
          '• [' + vaga.codigo + '] ' + vaga.cargo +
          ' — *' + formatarPrata(vaga.salarioPorTurno) + '/turno*',
        );
      }
      linhas.push('');
    }

    linhas.push('Para se candidatar: /candidatar <código>');
    linhas.push('Exemplo: /candidatar ATC-REP');
    linhas.push('A seleção automática leva cerca de 2 minutos; salários maiores são mais difíceis de conseguir.');
    return responder(sock, msg, idGrupo, 'Empregos disponíveis', linhas, {
      cabecalho: '💼 *EMPREGOS*',
    });
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Empregos disponíveis', [mensagemErro(erro)], {
      cabecalho: '💼 *EMPREGOS*',
    });
  }
}

async function handleCandidatar(sock, msg, idGrupo, caption) {
  try {
    const autor = await resolverAutor(msg);
    const codigoVaga = removerPrefixo(caption, 'candidatar')
      .split(/\s+/)[0]
      ?.trim()
      .toUpperCase();

    if (!codigoVaga) {
      return responder(sock, msg, idGrupo, 'Candidatura', [
        'Informe o código da vaga.',
        'Consulte as oportunidades com /empregos.',
        'Exemplo: /candidatar ATC-REP',
      ]);
    }

    const resultado = await services.empresasSistema.candidatar({
      idGrupo,
      candidatoJid: autor.jid,
      candidatoAliases: autor.aliases,
      codigoVaga,
    });

    return responder(sock, msg, idGrupo, 'Candidatura registrada', [
      '🏢 Empresa: *' + resultado.empresa.nome + '*',
      '💼 Cargo: *' + resultado.vaga.cargo + '*',
      '💰 Salário: *' + formatarPrata(resultado.vaga.salarioPorTurno) + '/turno*',
      '',
      'Sua candidatura está em análise.',
      'O resultado será enviado automaticamente em cerca de 2 minutos.',
      'Quanto maior o salário da vaga, menor a chance de aprovação.',
    ]);
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Candidatura', [mensagemErro(erro)]);
  }
}

module.exports = {
  handleEmpregos,
  handleCandidatar,
};
