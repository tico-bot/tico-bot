'use strict';

const {
  resolverDestinatario,
  responder,
  formatarPrata,
  resolveDisplayName,
  services,
} = require('./helpers');

async function cadastrar({ sock, msg, idGrupo, empresa, autor, detalhe }) {
  const partes = String(detalhe || '').split('|').map(parte => parte.trim());
  if (partes.length < 3 || !partes[1] || !partes[2]) {
    return responder(sock, msg, idGrupo, 'Cadastrar benefício', [
      'Use: /empresa ben add @pessoa | categoria | valor',
      'Categoria disponível: alimentacao.',
      'O benefício será pago a cada 30 turnos concluídos.',
    ]);
  }
  const destinatario = await resolverDestinatario(sock, idGrupo, msg);
  const beneficio = await services.beneficios.configurar({
    idGrupo,
    empresa,
    empregadorJid: autor.jid,
    empregadorAliases: autor.aliases,
    funcionarioJid: destinatario.jid,
    funcionarioAliases: destinatario.aliases,
    tipo: partes[1],
    valor: Number(partes[2]),
  });
  return responder(sock, msg, idGrupo, 'Benefício configurado', [
    'Funcionário: *' + destinatario.jid + '*',
    'Benefício: *' + beneficio.nome + '*',
    'Valor por ciclo: *' + formatarPrata(beneficio.valor) + '*',
    'Primeiro pagamento: após o turno *#' + beneficio.proximoPagamentoTurno + '*',
    'Periodicidade: *a cada 30 turnos concluídos*.',
  ], { mentions: [destinatario.jid] });
}

async function remover({ sock, msg, idGrupo, empresa, autor, detalhe }) {
  const partes = String(detalhe || '').split('|').map(parte => parte.trim());
  const destinatario = await resolverDestinatario(sock, idGrupo, msg);
  const encerrado = await services.beneficios.encerrar({
    idGrupo,
    empresa,
    empregadorJid: autor.jid,
    empregadorAliases: autor.aliases,
    funcionarioAliases: destinatario.aliases,
    tipo: partes[1] || partes[0],
  });
  return responder(sock, msg, idGrupo, 'Benefício encerrado', [
    'Funcionário: *' + destinatario.jid + '*',
    'Benefício: *' + encerrado.nome + '*',
    'Nenhum novo pagamento será agendado.',
  ], { mentions: [destinatario.jid] });
}

async function liquidar({ sock, msg, idGrupo, empresa, autor }) {
  const destinatario = await resolverDestinatario(sock, idGrupo, msg);
  const resultado = await services.beneficios.liquidarPendentesDesligamento({
    idGrupo,
    empresa,
    empregadorJid: autor.jid,
    empregadorAliases: autor.aliases,
    funcionarioAliases: destinatario.aliases,
  });
  if (!resultado.pagos.length && !resultado.pendentes.length) {
    return responder(sock, msg, idGrupo, 'Liquidação de benefícios', [
      'Este ex-funcionário não possui benefícios vencidos pendentes de pagamento.',
    ]);
  }
  const linhas = resultado.pagos.map(item =>
    '✅ *' + item.nome + '* — bruto ' + formatarPrata(item.valorBruto) +
    ', líquido ' + formatarPrata(item.valorLiquido),
  );
  if (resultado.pendentes.length) {
    linhas.push('', '⏳ ' + resultado.pendentes.length +
      ' benefício(s) ainda aguardam saldo livre. Os valores permanecem suspensos e não foram perdidos.');
  }
  return responder(sock, msg, idGrupo, 'Liquidação final de benefícios', linhas, {
    mentions: [destinatario.jid],
  });
}

async function listar({ sock, msg, idGrupo, empresa }) {
  const beneficios = await services.beneficios.listarDaEmpresa(idGrupo, empresa._id);
  if (!beneficios.length) {
    return responder(sock, msg, idGrupo, 'Benefícios da empresa', [
      'Sua empresa ainda não oferece benefícios recorrentes.',
      'Cadastre com /empresa ben add @pessoa | alimentacao | 150.',
    ]);
  }
  const linhas = await Promise.all(beneficios.map(async beneficio => {
    const nome = await resolveDisplayName(beneficio.funcionarioJid, sock, {}, {
      candidateJids: beneficio.funcionarioAliases,
      fallback: 'Funcionário',
    });
    return '• *' + nome + '* — ' + beneficio.nome +
      '\n  Valor: ' + formatarPrata(beneficio.valor) +
      '\n  Situação: ' + (beneficio.status === 'suspenso' ? 'pendente de liquidação final' : 'ativo') +
      '\n  Próximo pagamento: turno #' + beneficio.proximoPagamentoTurno +
      '\n  Já pagos: ' + beneficio.pagamentosRealizados;
  }));
  linhas.push('', 'Encerrar: /empresa ben rm @pessoa | categoria.');
  linhas.push('Liquidar pendências: /empresa ben pagar @pessoa.');
  return responder(sock, msg, idGrupo, 'Benefícios e pendências', linhas);
}

async function handleEmpresaBeneficios({ sock, msg, idGrupo, empresa, autor, operacao = 'listar', detalhe = '' }) {
  if (operacao === 'add') return cadastrar({ sock, msg, idGrupo, empresa, autor, detalhe });
  if (operacao === 'rm') return remover({ sock, msg, idGrupo, empresa, autor, detalhe });
  if (operacao === 'pagar') return liquidar({ sock, msg, idGrupo, empresa, autor });
  return listar({ sock, msg, idGrupo, empresa });
}

module.exports = { handleEmpresaBeneficios };
