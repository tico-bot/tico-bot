'use strict';

const repository = require('../../repositories/trabalho');
const {
  removerPrefixo,
  obterContextInfo,
  obterMensagemRespondida,
  obterIdMensagemEnvio,
  resolverAutor,
  resolverDestinatario,
  responder,
  formatarPrata,
  mensagemErro,
  obterEmpresaDoAutor,
  resolveDisplayName,
  services,
} = require('./helpers');

async function handleProporVaga(sock, msg, idGrupo, caption, comando = 'proporvaga') {
  if (!idGrupo?.endsWith('@g.us')) {
    return responder(sock, msg, idGrupo, 'Proposta', [
      'Use este comando dentro do grupo da empresa.',
    ]);
  }

  try {
    const autor = await resolverAutor(msg);
    const empresa = await obterEmpresaDoAutor(idGrupo, autor);
    const destinatario = await resolverDestinatario(sock, idGrupo, msg);
    const argumentos = removerPrefixo(caption, comando);
    const partes = argumentos.split('|').map(item => item.trim());
    const contexto = obterContextInfo(msg);
    const primeiraParte = partes[0] || '';
    const contemMencao = /^@/.test(primeiraParte) ||
      (contexto?.mentionedJid?.length > 0 && /^\+?\d{7,20}$/.test(primeiraParte.replace(/\D/g, '')));
    const campos = contemMencao || !primeiraParte ? partes.slice(1) : partes;

    if (campos.length < 2 || !campos[0] || !campos[1]) {
      return responder(sock, msg, idGrupo, 'Enviar proposta', [
        'Formato:',
        '/' + comando + ' @pessoa | Cargo | Salário por turno | Mensagem opcional',
        '',
        'Exemplo: /' + comando + ' @pessoa | Atendente | 150 | Horário flexível',
      ]);
    }

    const [cargo, salarioTexto, ...mensagemPartes] = campos;
    const proposta = await services.contratos.enviarProposta({
      idGrupo,
      empresa,
      empregadorJid: autor.jid,
      empregadorAliases: autor.aliases,
      candidatoJid: destinatario.jid,
      candidatoAliases: destinatario.aliases,
      cargo,
      salarioPorTurno: Number(salarioTexto.replace(/\./g, '').replace(',', '.')),
      mensagem: mensagemPartes.join(' | '),
    });

    const nome = await resolveDisplayName(destinatario.jid, sock, {}, {
      candidateJids: destinatario.aliases,
      fallback: 'Participante',
    });
    const envio = await responder(sock, msg, idGrupo, 'Nova proposta de emprego', [
      '🏢 Empresa: *' + empresa.nome + '*',
      '👤 Destinatário: *' + nome + '*',
      '💼 Cargo: *' + proposta.cargo + '*',
      '💰 Salário: *' + formatarPrata(proposta.salarioPorTurno) + '/turno*',
      proposta.mensagem ? '📝 ' + proposta.mensagem : '',
      '⌛ Validade: 15 minutos',
      '',
      'Responda a esta mensagem com */vaga sim* para aceitar ou */vaga nao* para recusar.',
    ].filter(Boolean), { mentions: [destinatario.jid] });
    const mensagemId = obterIdMensagemEnvio(envio);
    if (mensagemId) await repository.registrarMensagemProposta(idGrupo, proposta._id, mensagemId);
    return envio;
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Proposta', [mensagemErro(erro)]);
  }
}

async function handlePropostas(sock, msg, idGrupo) {
  try {
    const autor = await resolverAutor(msg);
    const propostas = await services.contratos.listarPropostasRecebidas(idGrupo, autor.aliases);
    if (!propostas.length) {
      return responder(sock, msg, idGrupo, 'Propostas recebidas', [
        'Você não possui propostas pendentes.',
      ]);
    }

    for (const proposta of propostas) {
      const envio = await responder(sock, msg, idGrupo, 'Proposta recebida', [
        '🏢 Empresa: *' + proposta.empresaNome + '*',
        '💼 Cargo: *' + proposta.cargo + '*',
        '💰 Salário: *' + formatarPrata(proposta.salarioPorTurno) + '/turno*',
        proposta.mensagem ? '📝 ' + proposta.mensagem : '',
        '⌛ Validade: 15 minutos',
        '',
        'Responda a esta mensagem com */vaga sim* para aceitar ou */vaga nao* para recusar.',
      ].filter(Boolean));
      const mensagemId = obterIdMensagemEnvio(envio);
      if (mensagemId) await repository.registrarMensagemProposta(idGrupo, proposta._id, mensagemId);
    }
    return;
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Propostas recebidas', [mensagemErro(erro)]);
  }
}

async function processarRespostaProposta(sock, msg, idGrupo, codigo, acao) {
  try {
    const autor = await resolverAutor(msg);
    const resultado = acao === 'aceitarproposta'
      ? await services.contratos.aceitarProposta({
        idGrupo,
        codigo,
        candidatoJid: autor.jid,
        candidatoAliases: autor.aliases,
      })
      : await services.contratos.recusarProposta({
        idGrupo,
        codigo,
        candidatoJid: autor.jid,
        candidatoAliases: autor.aliases,
      });

    return responder(sock, msg, idGrupo, acao === 'aceitarproposta' ? 'Contrato firmado' : 'Proposta recusada', [
      acao === 'aceitarproposta'
        ? 'Você aceitou a proposta de *' + resultado.contrato.empresaNome + '*.'
        : 'Você recusou a proposta de *' + resultado.empresaNome + '*.',
      acao === 'aceitarproposta' ? '💼 Cargo: *' + resultado.contrato.cargo + '*' : '',
      acao === 'aceitarproposta'
        ? '💰 Salário por turno: *' + formatarPrata(resultado.contrato.salarioPorTurno) + '*'
        : '',
      acao === 'aceitarproposta' ? 'Use /work para registrar seus turnos.' : '',
    ].filter(Boolean));
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Resposta de proposta', [mensagemErro(erro)]);
  }
}

async function responderProposta(sock, msg, idGrupo, caption, acao) {
  const codigo = removerPrefixo(caption, acao).split(/\s+/)[0]?.trim().toLowerCase();
  if (!/^[a-f0-9]{8}$/.test(codigo || '')) {
    return responder(sock, msg, idGrupo, 'Resposta de proposta', [
      'O formato antigo precisa do código da proposta.',
      'Na forma nova, responda à mensagem da proposta com /vaga sim ou /vaga nao.',
    ]);
  }
  return processarRespostaProposta(sock, msg, idGrupo, codigo, acao);
}

async function handleVaga(sock, msg, idGrupo, caption) {
  try {
    const argumentos = removerPrefixo(caption, 'vaga');
    const decisao = argumentos.split(/\s+/)[0]?.trim().toLowerCase();
    if (['sim', 'aceitar', 'nao', 'não', 'recusar'].includes(decisao)) {
      const mensagemId = obterMensagemRespondida(msg);
      if (!mensagemId) {
        return responder(sock, msg, idGrupo, 'Responder proposta', [
          'Responda à mensagem da proposta enviada pelo Tico.',
          'Use /vaga sim para aceitar ou /vaga nao para recusar.',
        ]);
      }
      const proposta = await repository.buscarPropostaPorMensagem(idGrupo, mensagemId);
      if (!proposta) {
        return responder(sock, msg, idGrupo, 'Proposta não encontrada', [
          'A mensagem respondida não corresponde a uma proposta ativa do Tico CLT.',
          'Consulte suas propostas com /vagas para receber uma nova mensagem de resposta.',
        ]);
      }
      const acao = ['sim', 'aceitar'].includes(decisao) ? 'aceitarproposta' : 'recusarproposta';
      return processarRespostaProposta(sock, msg, idGrupo, proposta.codigo, acao);
    }
    return handleProporVaga(sock, msg, idGrupo, caption, 'vaga');
  } catch (erro) {
    return responder(sock, msg, idGrupo, 'Proposta', [mensagemErro(erro)]);
  }
}

async function handleAceitarProposta(sock, msg, idGrupo, caption) {
  return responderProposta(sock, msg, idGrupo, caption, 'aceitarproposta');
}

async function handleRecusarProposta(sock, msg, idGrupo, caption) {
  return responderProposta(sock, msg, idGrupo, caption, 'recusarproposta');
}

module.exports = {
  handleProporVaga,
  handleVaga,
  handlePropostas,
  handleAceitarProposta,
  handleRecusarProposta,
};
