'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');
const { sendNativeFlowMenu } = require('../utilidade/play-interactive');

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
        '▸ ' + P + 'sexoppp <orientação>',
        '',
        '🎨 *PERSONALIZAÇÃO*',
        '▸ ' + P + 'fotoppp',
        '▸ ' + P + 'pppbio <texto>',
        '',
        '⚙️ *PREFERÊNCIAS*',
        '▸ ' + P + 'interesseppp <gênero>',
        '▸ ' + P + 'numeroppp <numero/nenhum>',
        '▸ ' + P + 'filtroppp <+18/-18>',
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
        '▸ ' + P + 'mepegam',
        '▸ ' + P + 'matchs',
        '▸ ' + P + 'meuppp',
        '▸ ' + P + 'vercontato <ID>'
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

function montarMenuCompletoPPP(P, aviso = '') {
  const linhas = [
    '🪪 *CADASTRO & PERFIL*',
    '  ▸ ' + P + 'menuppp 1',
    '  ▸ ' + P + 'regppp <idade> [apelido]',
    '  ▸ ' + P + 'nomeppp <nome>',
    '  ▸ ' + P + 'idadeppp <idade>',
    '  ▸ ' + P + 'generoppp <gênero>',
    '  ▸ ' + P + 'sexoppp <orientação>',
    '  ▸ ' + P + 'fotoppp',
    '  ▸ ' + P + 'pppbio <texto>',
    '  ▸ ' + P + 'interesseppp <gênero>',
    '  ▸ ' + P + 'numeroppp <número/nenhum>',
    '  ▸ ' + P + 'filtroppp <+18/-18>',
    '  ▸ ' + P + 'sairppp',
    '',
    '🔎 *DESCOBERTA & MATCHES*',
    '  ▸ ' + P + 'menuppp 2',
    '  ▸ ' + P + 'ppp',
    '  ▸ ' + P + 'pegopensopasso',
    '  ▸ ' + P + 'pego <ID>',
    '  ▸ ' + P + 'penso <ID>',
    '  ▸ ' + P + 'passo <ID>',
    '  ▸ ' + P + 'verppp <ID>',
    '  ▸ ' + P + 'mepegam',
    '  ▸ ' + P + 'matchs',
    '  ▸ ' + P + 'meuppp',
    '  ▸ ' + P + 'vercontato <ID>',
    '',
    '🏆 *RANKINGS & SEGURANÇA*',
    '  ▸ ' + P + 'menuppp 3',
    '  ▸ ' + P + 'rankppp',
    '  ▸ ' + P + 'rankpasso',
    '  ▸ ' + P + 'rankpenso',
    '  ▸ ' + P + 'denunciar <ID> <motivo>',
    '',
    '📌 *REGRAS*',
    '  • Perfis de menores e adultos permanecem separados.',
    '  • Orientação e contato são recursos exclusivos para maiores de 18 anos.',
    '  • O número fica oculto por padrão.',
    '  • O contato exige Match e consentimento mútuo.',
    '  • Preferências e consultas de contato devem ser feitas no privado.',
  ];

  if (aviso) linhas.unshift('• ' + aviso, '');
  return linhas.join('\n');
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

const BOTOES_MENU_PPP = Object.freeze([
  { label: 'Cadastro e perfil', id: 'tico:menuppp:1' },
  { label: 'Descobrir e Matches', id: 'tico:menuppp:2' },
  { label: 'Rankings e segurança', id: 'tico:menuppp:3' },
]);

async function enviarMenuPPP(sock, msg, jid, texto, titulo, interfaceOptions = {}, buttons = BOTOES_MENU_PPP) {
  if (interfaceOptions?.modoInterface === 'interativo') {
    const enviado = await sendNativeFlowMenu(sock, jid, {
      title: titulo || 'PPP — MENU',
      subtitle: 'Navegação do PPP Tico',
      bodyText: texto,
      footer: 'PPP Tico · Escolha uma opção',
      buttons,
    }).catch(error => {
      console.warn('[PPP] Não foi possível enviar o menu interativo:', error.message);
      return false;
    });
    if (enviado) return;
  }

  await enviarMenuComandos(sock, msg, jid, texto, titulo);
}

async function handleMenuPPP(sock, msg, jid, getPrefix, opcao = '', interfaceOptions = {}) {
  const P = obterPrefixo(jid, getPrefix);
  const partes = obterPartesMenuPPP(P);
  const escolha = String(opcao || '').trim().split(/\s+/u)[0];

  if (!escolha) {
    await enviarMenuPPP(
      sock,
      msg,
      jid,
      interfaceOptions?.modoInterface === 'interativo' ? montarMenuPrincipalPPP(P) : montarMenuCompletoPPP(P),
      '💘 PPP — MENU',
      interfaceOptions
    );
    return;
  }

  const parte = partes.find(item => item.numero === escolha);
  if (!parte) {
    const aviso = '⚠️ Opção inválida. Escolha 1, 2 ou 3.';
    await enviarMenuPPP(
      sock,
      msg,
      jid,
      interfaceOptions?.modoInterface === 'interativo' ? montarMenuPrincipalPPP(P, aviso) : montarMenuCompletoPPP(P, aviso),
      '💘 PPP — MENU',
      interfaceOptions
    );
    return;
  }

  const linhas = [
    ...parte.linhas,
    '',
    '▸ ' + P + 'menuppp'
  ];
  await enviarMenuPPP(
    sock,
    msg,
    jid,
    linhas.join('\n'),
    parte.titulo,
    interfaceOptions,
    [{ label: 'Voltar ao menu PPP', id: 'tico:menuppp:back' }]
  );
}

module.exports = { handleMenuPPP };
