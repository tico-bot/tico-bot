'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

async function handleMenuPPP(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    'Todos os comandos do PPP Tico',
    '',
    '🪪 *CADASTRO E PERFIL*',
    '  ▸ ' + P + 'regppp <idade> [apelido] — iniciar seu cadastro',
    '  ▸ ' + P + 'nomeppp <nome> — alterar seu nickname',
    '  ▸ ' + P + 'idadeppp <idade> — actualizar sua idade declarada',
    '  ▸ ' + P + 'generoppp <gênero> — informar seu gênero',
    '  ▸ ' + P + 'sexoppp <orientação> — informar orientação (somente 18+)',
    '  ▸ ' + P + 'interesseppp <gênero> — definir quem deseja encontrar (privado)',
    '  ▸ ' + P + 'numeroppp <numero/nenhum> — autorizar ou ocultar contacto (privado)',
    '  ▸ ' + P + 'fotoppp — definir foto enviando ou respondendo a uma imagem',
    '  ▸ ' + P + 'pppbio <texto> — escrever sobre você',
    '  ▸ ' + P + 'filtroppp <+18/-18> — filtrar faixa etária (privado)',
    '  ▸ ' + P + 'sairppp — excluir seu perfil deste grupo',
    '',
    '🔎 *DESCOBRIR E INTERAGIR*',
    '  ▸ ' + P + 'ppp ou ' + P + 'pegopensopasso — ver um perfil',
    '  ▸ ' + P + 'pego <ID> — demonstrar interesse',
    '  ▸ ' + P + 'penso <ID> — marcar dúvida',
    '  ▸ ' + P + 'passo <ID> — passar o perfil',
    '  ▸ ' + P + 'mepegam — consultar no privado quantas pessoas demonstraram interesse',
    '  ▸ ' + P + 'matchs — consultar no privado seus Matches',
    '  ▸ ' + P + 'vercontato <ID> — consultar contacto de um Match (privado, com autorização mútua 18+)',
    '  ▸ ' + P + 'meuppp — receber seu perfil e estatísticas no privado',
    '  ▸ ' + P + 'verppp <ID> — consultar novamente um perfil disponível',
    '',
    '🏆 *ESTATÍSTICAS E RANKINGS*',
    '  ▸ ' + P + 'rankppp — ranking de mais PEGO',
    '  ▸ ' + P + 'rankpasso — ranking de mais PASSO',
    '  ▸ ' + P + 'rankpenso — ranking de mais PENSO',
    '',
    '🛡️ *SEGURANÇA*',
    '  ▸ ' + P + 'denunciar <ID> <motivo> — denunciar abuso no privado',
    '',
    '📌 *REGRAS IMPORTANTES*',
    '  ▸ Perfis e escolhas são publicados no próprio grupo.',
    '  ▸ Menores de 13 a 17 anos só recebem perfis de 13 a 17; adultos só recebem perfis 18+.',
    '  ▸ A orientação sexual só pode ser preenchida em perfis adultos.',
    '  ▸ A preferência de gênero e o filtro de idade são configurados no privado.',
    '  ▸ O número fica oculto por padrão. !numeroppp numero activa a autorização para perfis adultos.',
    '  ▸ !vercontato só funciona quando há Match e ambos os perfis adultos autorizaram a partilha.',
    '  ▸ O aviso público de Match não revela nomes nem contactos.',
    '  ▸ A idade é autodeclarada e não verificada pelo Tico.',
    '',
    'Use ' + P + 'menuppp para consultar estas instruções novamente.'
  ].join('\n');

  await enviarMenu(sock, msg, jid, menu, '💘 PPP TICO — PERFIS E MATCH');
}

module.exports = { handleMenuPPP };
