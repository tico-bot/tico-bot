'use strict';

const {
  PPPPerfil, obterFaixaEtaria, normalizarOpcao, obterGeneroPPP,
  idsUnicos, responder, localizarPerfilDoUsuario,
} = require('./ppp.shared');
const { mensagemCadastroPPP } = require('../../utils/ppp-site');

function limitesDaFaixa(faixa) {
  return faixa === '13-17' ? { min: 13, max: 17 } : { min: 18, max: 100 };
}

async function obterPerfilDoGrupo(sock, msg, jid, senderJid, aliases) {
  if (!jid.endsWith('@g.us')) {
    await responder(sock, jid, mensagemCadastroPPP(), msg);
    return null;
  }
  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) {
    await responder(sock, jid, mensagemCadastroPPP(), msg);
    return null;
  }
  return perfil;
}

async function obterPerfisNoPrivado(sock, msg, jid, aliases, comando) {
  if (jid.endsWith('@g.us')) {
    await responder(sock, jid, 'Para manter essa preferência fora do histórico do grupo, envie !' + comando + ' no privado do Tico.', msg);
    return null;
  }
  const perfis = await PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: idsUnicos(aliases) } },
      { identificadores: { $in: idsUnicos(aliases) } },
    ],
  });
  if (!perfis.length) {
    await responder(sock, jid, mensagemCadastroPPP(), msg);
    return null;
  }
  return perfis;
}

async function handleIdade(sock, msg, jid, senderJid, aliases, args) {
  const perfil = await obterPerfilDoGrupo(sock, msg, jid, senderJid, aliases);
  if (!perfil) return;
  const idade = Number(String(args || '').trim());
  const faixa = obterFaixaEtaria(idade);
  if (!faixa) {
    await responder(sock, jid, 'Informe uma idade inteira entre 13 e 100. Exemplo: !idadeppp 24.', msg);
    return;
  }
  if (faixa !== perfil.faixaEtaria) {
    await responder(sock, jid, 'Por segurança, não é possível mudar um perfil de menor para adulto (ou o contrário) pela edição. Para mudar de faixa, exclua o perfil com !sairppp e faça um novo cadastro.', msg);
    return;
  }
  perfil.idade = idade;
  await perfil.save();
  await responder(sock, jid, 'Idade declarada actualizada. Ela continuará visível no cartão do grupo.', msg);
}

async function handlePreferencia(sock, msg, jid, senderJid, aliases, args) {
  const perfis = await obterPerfisNoPrivado(sock, msg, jid, aliases, 'interesseppp');
  if (!perfis) return;
  const valor = normalizarOpcao(args);
  let preferencia = 'todos';
  if (!['todos', 'qualquer', 'sem-filtro', 'limpar'].includes(valor)) {
    preferencia = obterGeneroPPP(valor);
    if (!preferencia) {
      await responder(sock, jid, 'Use: !interesseppp todos, homem, mulher, não-binário, agênero ou outro. A configuração é feita no privado e não aparece nos cartões do grupo.', msg);
      return;
    }
  }
  await Promise.all(perfis.map(perfil => {
    perfil.preferenciaGenero = preferencia;
    return perfil.save();
  }));
  await responder(sock, jid, 'Preferência de descoberta actualizada nos seus perfis activos. O Tico não mostra essa configuração nos grupos.', msg);
}

async function handleFiltroIdade(sock, msg, jid, senderJid, aliases, args) {
  const perfis = await obterPerfisNoPrivado(sock, msg, jid, aliases, 'filtroppp');
  if (!perfis) return;
  const texto = String(args || '').trim().toLowerCase();
  if (['limpar', 'todos', 'resetar'].includes(texto)) {
    await Promise.all(perfis.map(perfil => {
      perfil.idadeBuscaMin = null;
      perfil.idadeBuscaMax = null;
      return perfil.save();
    }));
    await responder(sock, jid, 'Filtros de idade removidos dos seus perfis activos. A separação entre menores e adultos continua activa.', msg);
    return;
  }
  const partes = texto.match(/^(\d{1,3})\s*[-–]\s*(\d{1,3})$/);
  if (!partes) {
    await responder(sock, jid, 'Informe um intervalo, por exemplo !filtroppp 20-30, ou use !filtroppp limpar.', msg);
    return;
  }
  const min = Number(partes[1]);
  const max = Number(partes[2]);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) {
    await responder(sock, jid, 'Informe um intervalo válido com idade mínima menor ou igual à máxima.', msg);
    return;
  }
  const compativeis = perfis.filter(perfil => {
    const limites = limitesDaFaixa(perfil.faixaEtaria);
    return min >= limites.min && max <= limites.max;
  });
  if (!compativeis.length) {
    await responder(sock, jid, 'Esse intervalo atravessa os limites de segurança das suas faixas etárias. Use um intervalo entre 13–17 para perfis de menores ou entre 18–100 para perfis de adultos.', msg);
    return;
  }
  await Promise.all(compativeis.map(perfil => {
    perfil.idadeBuscaMin = min;
    perfil.idadeBuscaMax = max;
    return perfil.save();
  }));
  const ignorados = perfis.length - compativeis.length;
  const aviso = ignorados ? ' ' + ignorados + ' perfil(is) de outra faixa não foram alterados.' : '';
  await responder(sock, jid, 'Filtro de idade definido para *' + min + ' a ' + max + ' anos* nos perfis compatíveis.' + aviso, msg);
}


async function handleFiltroFaixa(sock, msg, jid, senderJid, aliases, args) {
  const perfis = await obterPerfisNoPrivado(sock, msg, jid, aliases, 'filtroppp');
  if (!perfis) return;
  const valor = normalizarOpcao(args);
  if (!['+18', '-18', 'limpar'].includes(valor)) {
    await responder(sock, jid, 'Use !filtroppp +18 para perfis adultos, !filtroppp -18 para perfis de 13 a 17 anos ou !filtroppp limpar para remover o filtro adicional.', msg);
    return;
  }
  if (valor === 'limpar') {
    await Promise.all(perfis.map(perfil => { perfil.idadeBuscaMin = null; perfil.idadeBuscaMax = null; return perfil.save(); }));
    await responder(sock, jid, 'Filtro adicional removido. A separação entre menores e adultos continua activa.', msg);
    return;
  }
  const faixa = valor === '+18' ? '18+' : '13-17';
  const compativeis = perfis.filter(perfil => perfil.faixaEtaria === faixa);
  if (!compativeis.length) {
    await responder(sock, jid, valor === '+18' ? 'Esse filtro só pode ser aplicado a um perfil adulto (18+).' : 'Esse filtro só pode ser aplicado a um perfil de 13 a 17 anos.', msg);
    return;
  }
  await Promise.all(compativeis.map(perfil => {
    perfil.idadeBuscaMin = faixa === '18+' ? 18 : 13;
    perfil.idadeBuscaMax = faixa === '18+' ? 100 : 17;
    return perfil.save();
  }));
  await responder(sock, jid, 'Filtro ' + valor + ' activado nos perfis compatíveis. A separação de segurança do PPP permanece activa.', msg);
}

async function handleOrientacao(sock, msg, jid, senderJid, aliases, args) {
  const perfis = await obterPerfisNoPrivado(sock, msg, jid, aliases, 'sexoppp');
  if (!perfis) return;
  const adultos = perfis.filter(perfil => perfil.faixaEtaria === '18+');
  if (!adultos.length) {
    await responder(sock, jid, 'Por privacidade, o campo de orientação sexual não está disponível para perfis de menores de 18 anos.', msg);
    return;
  }
  const valor = normalizarOpcao(args);
  const opcoes = {
    hetero: 'heterossexual', heterossexual: 'heterossexual',
    homo: 'homossexual', homossexual: 'homossexual',
    bi: 'bissexual', bissexual: 'bissexual',
    pan: 'pansexual', pansexual: 'pansexual',
    assexual: 'assexual', demi: 'demissexual', demissexual: 'demissexual',
    queer: 'queer', outro: 'outro',
  };
  if (['limpar', 'nenhuma', 'nao-informar'].includes(valor)) {
    await Promise.all(adultos.map(perfil => { perfil.orientacaoSexual = null; return perfil.save(); }));
    await responder(sock, jid, 'Orientação removida dos seus perfis adultos.', msg);
    return;
  }
  const orientacao = opcoes[valor];
  if (!orientacao) {
    await responder(sock, jid, 'Use !sexoppp heterossexual, homossexual, bissexual, pansexual, assexual, demissexual, queer, outro ou limpar. Disponível apenas para perfis 18+.', msg);
    return;
  }
  await Promise.all(adultos.map(perfil => { perfil.orientacaoSexual = orientacao; return perfil.save(); }));
  await responder(sock, jid, 'Orientação actualizada nos seus perfis adultos. Ela só será mostrada nos cartões 18+.', msg);
}

async function handleNumero(sock, msg, jid, senderJid, aliases, args) {
  const perfis = await obterPerfisNoPrivado(sock, msg, jid, aliases, 'numeroppp');
  if (!perfis) return;
  const valor = normalizarOpcao(args);
  if (!['numero', 'nenhum'].includes(valor)) {
    await responder(sock, jid, 'Use !numeroppp numero para permitir partilha do seu contacto com um Match adulto, ou !numeroppp nenhum para ocultá-lo.', msg);
    return;
  }
  const isAdult = perfil => perfil.faixaEtaria === '18+' && obterFaixaEtaria(perfil.idade) === '18+';
  const adultos = perfis.filter(isAdult);
  await Promise.all(perfis.map(perfil => {
    perfil.permitirContato = valor === 'numero' && isAdult(perfil);
    return perfil.save();
  }));
  if (valor === 'numero' && !adultos.length) {
    await responder(sock, jid, 'A partilha de telefone pelo PPP é exclusiva de perfis adultos (18+).', msg);
    return;
  }
  await responder(sock, jid, valor === 'numero'
    ? 'Partilha de contato autorizada nos seus perfis adultos. Um número só será entregue após um Match ativo e quando ambos os participantes tiverem autorizado.'
    : 'Partilha de contato desativada. Os seus números não serão fornecidos pelo PPP.', msg);
}

module.exports = { handleIdade, handlePreferencia, handleFiltroIdade, handleFiltroFaixa, handleOrientacao, handleNumero, limitesDaFaixa };
