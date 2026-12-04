'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

function obterPartesMenuPPP(P) {
  return [
    {
      numero: '1',
      titulo: '💘 PPP TICO — 1: CADASTRO E PERFIL',
      descricao: 'Crie e personalize seu perfil, actualize seus dados e configure suas preferências.',
      linhas: [
        '━━━━━━━━━━━━━━━━━━━━',
        '🪪 *CADASTRO*',
        '  ▸ ' + P + 'regppp <idade> [apelido] — iniciar seu cadastro',
        '  ▸ ' + P + 'nomeppp <nome> — alterar seu nickname',
        '  ▸ ' + P + 'idadeppp <idade> — actualizar sua idade declarada',
        '  ▸ ' + P + 'generoppp <gênero> — informar seu gênero',
        '  ▸ ' + P + 'sexoppp <orientação> — informar orientação (somente 18+)',
        '',
        '━━━━━━━━━━━━━━━━━━━━',
        '🎨 *PERSONALIZAÇÃO E PREFERÊNCIAS*',
        '  ▸ ' + P + 'interesseppp <gênero> — definir quem deseja encontrar (privado)',
        '  ▸ ' + P + 'numeroppp <numero/nenhum> — autorizar ou ocultar contacto (privado)',
        '  ▸ ' + P + 'fotoppp — definir foto enviando ou respondendo a uma imagem',
        '  ▸ ' + P + 'pppbio <texto> — escrever sobre você',
        '  ▸ ' + P + 'filtroppp <+18/-18> — filtrar faixa etária (privado)',
        '  ▸ ' + P + 'sairppp — excluir seu perfil deste grupo'
      ]
    },
    {
      numero: '2',
      titulo: '💘 PPP TICO — 2: DESCOBRIR E MATCHES',
      descricao: 'Encontre perfis da rede PPP, escolha PEGO, PENSO ou PASSO e acompanhe seus Matches.',
      linhas: [
        '━━━━━━━━━━━━━━━━━━━━',
        '🔎 *DESCOBRIR PERFIS*',
        '  ▸ ' + P + 'ppp ou ' + P + 'pegopensopasso — ver um perfil',
        '  ▸ ' + P + 'pego <ID> — demonstrar interesse',
        '  ▸ ' + P + 'penso <ID> — marcar dúvida',
        '  ▸ ' + P + 'passo <ID> — passar o perfil',
        '  ▸ ' + P + 'verppp <ID> — consultar novamente um perfil disponível',
        '',
        '━━━━━━━━━━━━━━━━━━━━',
        '💞 *MATCHES E CONTACTOS*',
        '  ▸ ' + P + 'mepegam — consultar no privado quantas pessoas demonstraram interesse',
        '  ▸ ' + P + 'matchs — consultar no privado seus Matches',
        '  ▸ ' + P + 'vercontato <ID> — consultar contacto de um Match (privado, com autorização mútua 18+)',
        '  ▸ ' + P + 'meuppp — receber seu perfil e estatísticas no privado'
      ]
    },
    {
      numero: '3',
      titulo: '💘 PPP TICO — 3: RANKINGS E SEGURANÇA',
      descricao: 'Consulte os rankings, saiba como denunciar e veja as regras de privacidade e segurança.',
      linhas: [
        '━━━━━━━━━━━━━━━━━━━━',
        '🏆 *ESTATÍSTICAS E RANKINGS*',
        '  ▸ ' + P + 'rankppp — ranking de mais PEGO',
        '  ▸ ' + P + 'rankpasso — ranking de mais PASSO',
        '  ▸ ' + P + 'rankpenso — ranking de mais PENSO',
        '',
        '━━━━━━━━━━━━━━━━━━━━',
        '🛡️ *SEGURANÇA E DENÚNCIAS*',
        '  ▸ ' + P + 'denunciar <ID> <motivo> — denunciar abuso no privado',
        '',
        '━━━━━━━━━━━━━━━━━━━━',
        '📌 *REGRAS IMPORTANTES*',
        '  ▸ Perfis de outros grupos onde o Tico participa também podem aparecer aqui.',
        '  ▸ As escolhas são publicadas no grupo onde o perfil foi apresentado.',
        '  ▸ Menores de 13 a 17 anos só recebem perfis de 13 a 17; adultos só recebem perfis 18+.',
        '  ▸ A orientação sexual só pode ser preenchida em perfis adultos.',
        '  ▸ A preferência de gênero e o filtro de idade são configurados no privado.',
        '  ▸ O número fica oculto por padrão. ' + P + 'numeroppp numero activa a autorização para perfis adultos.',
        '  ▸ ' + P + 'vercontato só funciona quando há Match e ambos os perfis adultos autorizaram a partilha.',
        '  ▸ O aviso público de Match não revela nomes nem contactos.',
        '  ▸ A idade é autodeclarada e não verificada pelo Tico.'
      ]
    }
  ];
}

function montarMenuPrincipalPPP(P, aviso = '') {
  const linhas = [
    'Escolha uma das três áreas do PPP Tico para consultar os comandos.',
    '',
    '━━━━━━━━━━━━━━━━━━━━',
    '🪪 *1. CADASTRO E PERFIL*',
    'Crie seu perfil, altere informações, adicione foto e configure suas preferências.',
    '  ▸ Para abrir: ' + P + 'menuppp 1',
    '',
    '━━━━━━━━━━━━━━━━━━━━',
    '🔎 *2. DESCOBRIR E MATCHES*',
    'Explore perfis de todos os grupos do Tico, envie suas escolhas e consulte seus Matches.',
    '  ▸ Para abrir: ' + P + 'menuppp 2',
    '',
    '━━━━━━━━━━━━━━━━━━━━',
    '🏆 *3. RANKINGS E SEGURANÇA*',
    'Veja os rankings, conheça as regras de privacidade e saiba como denunciar.',
    '  ▸ Para abrir: ' + P + 'menuppp 3',
    '',
    '━━━━━━━━━━━━━━━━━━━━',
    '📌 *COMO NAVEGAR*',
    'Use ' + P + 'menuppp para voltar a esta página inicial a qualquer momento.'
  ];

  if (aviso) linhas.unshift(aviso, '');
  return linhas.join('\n');
}

async function handleMenuPPP(sock, msg, jid, getPrefix, opcao = '') {
  const P = obterPrefixo(jid, getPrefix);
  const partes = obterPartesMenuPPP(P);
  const escolha = String(opcao || '').trim().split(/\s+/u)[0];

  if (!escolha) {
    const menu = montarMenuPrincipalPPP(P);
    await enviarMenu(sock, msg, jid, menu, '💘 PPP TICO — CENTRAL DE MENUS');
    return;
  }

  const parte = partes.find(item => item.numero === escolha);
  if (!parte) {
    const aviso = '⚠️ Opção inválida. Escolha 1, 2 ou 3 para abrir um dos menus.';
    await enviarMenu(sock, msg, jid, montarMenuPrincipalPPP(P, aviso), '💘 PPP TICO — CENTRAL DE MENUS');
    return;
  }

  const linhas = [
    parte.descricao,
    '',
    ...parte.linhas,
    '',
    '↩️ Para voltar à central de menus: ' + P + 'menuppp'
  ];
  await enviarMenu(sock, msg, jid, linhas.join('\n'), parte.titulo);
}

module.exports = { handleMenuPPP };
