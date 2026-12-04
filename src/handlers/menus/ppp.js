'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

function obterPartesMenuPPP(P) {
  return [
    {
      numero: '1',
      titulo: '💘 PPP 1 — PERFIL',
      linhas: [
        '🪪 *CADASTRO*',
        '▸ ' + P + 'regppp <idade> [apelido]',
        '▸ ' + P + 'nomeppp <nome>',
        '▸ ' + P + 'idadeppp <idade>',
        '▸ ' + P + 'generoppp <gênero>',
        '▸ ' + P + 'sexoppp <orientação> (18+)',
        '',
        '🎨 *PERSONALIZAÇÃO*',
        '▸ ' + P + 'fotoppp (responda com imagem)',
        '▸ ' + P + 'pppbio <texto>',
        '',
        '⚙️ *PREFERÊNCIAS*',
        '▸ ' + P + 'interesseppp <gênero> (privado)',
        '▸ ' + P + 'numeroppp <numero/nenhum> (privado)',
        '▸ ' + P + 'filtroppp <+18/-18> (privado)',
        '▸ ' + P + 'sairppp'
      ]
    },
    {
      numero: '2',
      titulo: '💘 PPP 2 — DESCOBERTA',
      linhas: [
        '🔎 *DESCOBRIR PERFIS*',
        '▸ ' + P + 'ppp / ' + P + 'pegopensopasso',
        '▸ ' + P + 'pego <ID>',
        '▸ ' + P + 'penso <ID>',
        '▸ ' + P + 'passo <ID>',
        '▸ ' + P + 'verppp <ID>',
        '',
        '💞 *MATCHES*',
        '▸ ' + P + 'mepegam (privado)',
        '▸ ' + P + 'matchs (privado)',
        '▸ ' + P + 'meuppp (privado)',
        '▸ ' + P + 'vercontato <ID> (privado, 18+)'
      ]
    },
    {
      numero: '3',
      titulo: '💘 PPP 3 — RANKINGS',
      linhas: [
        '🏆 *RANKINGS*',
        '▸ ' + P + 'rankppp — mais PEGO',
        '▸ ' + P + 'rankpasso — mais PASSO',
        '▸ ' + P + 'rankpenso — mais PENSO',
        '',
        '🛡️ *DENÚNCIA*',
        '▸ ' + P + 'denunciar <ID> <motivo>',
        '',
        '📌 *REGRAS DO PPP*',
        '• Perfis circulam entre os grupos do Tico.',
        '• PEGO/PENSO/PASSO no grupo da publicação.',
        '• 13–17: só perfis 13–17. 18+: só adultos.',
        '• Orientação e contacto: apenas 18+.',
        '• Número oculto por padrão.',
        '• Contacto exige Match e consentimento mútuo.',
        '• Ambos devem continuar nos grupos de origem.',
        '• Match público não revela identidades.',
        '• Preferências e filtro são definidos no privado.',
        '• A idade é declarada; o Tico não a verifica.'
      ]
    }
  ];
}

function montarMenuPrincipalPPP(P, aviso = '') {
  const linhas = [
    'Escolha uma opção:',
    '',
    '🪪 *1. CADASTRO E PERFIL*',
    'Criar e editar seu perfil.',
    '↳ ' + P + 'menuppp 1',
    '',
    '🔎 *2. DESCOBRIR E MATCHES*',
    'Ver perfis e consultar Matches.',
    '↳ ' + P + 'menuppp 2',
    '',
    '🏆 *3. RANKINGS E SEGURANÇA*',
    'Rankings, denúncias e regras.',
    '↳ ' + P + 'menuppp 3',
    '',
    '↩️ Voltar aqui: ' + P + 'menuppp'
  ];

  if (aviso) linhas.unshift(aviso, '');
  return linhas.join('\n');
}

async function handleMenuPPP(sock, msg, jid, getPrefix, opcao = '') {
  const P = obterPrefixo(jid, getPrefix);
  const partes = obterPartesMenuPPP(P);
  const escolha = String(opcao || '').trim().split(/\s+/u)[0];

  if (!escolha) {
    await enviarMenu(
      sock,
      msg,
      jid,
      montarMenuPrincipalPPP(P),
      '💘 PPP — MENU'
    );
    return;
  }

  const parte = partes.find(item => item.numero === escolha);
  if (!parte) {
    const aviso = '⚠️ Opção inválida. Escolha 1, 2 ou 3.';
    await enviarMenu(
      sock,
      msg,
      jid,
      montarMenuPrincipalPPP(P, aviso),
      '💘 PPP — MENU'
    );
    return;
  }

  const linhas = [
    ...parte.linhas,
    '',
    '↩️ Voltar: ' + P + 'menuppp'
  ];
  await enviarMenu(sock, msg, jid, linhas.join('\n'), parte.titulo);
}

module.exports = { handleMenuPPP };
