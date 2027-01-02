'use strict';

const { obterPrefixo, compactarLinhasComandos } = require('./helpers');
const { sendNativeFlowMenu } = require('../utilidade/play-interactive');
const { PPP_SITE_URL } = require('../../utils/ppp-site');

function obterPartesMenuPPP(P) {
  return [
    {
      numero: '1',
      titulo: '💘 PPP 1 — PERFIL',
      linhas: [
        '🪪 *CADASTRO PELO WHATSAPP OU SITE*',
        'Você pode criar seu perfil directamente nesta conversa com o Tico ou continuar usando o site.',
        '',
        '━━━━━━━━━━━━',
        '*CADASTRAR PELO WHATSAPP*',
        '▸ Abra o privado do Tico.',
        '▸ Envie !regppp e responda às perguntas.',
        '▸ Para interromper, envie !cancelarppp.',
        '',
        '*CADASTRAR / ADMINISTRAR PELO SITE*',
        PPP_SITE_URL,
        '',
        'As duas opções usam a mesma Rede PPP e impedem um segundo perfil ativo para o mesmo número.'
      ]
    },
    {
      numero: '2',
      titulo: '💘 PPP 2 — DESCOBERTA',
      linhas: [
        '🔎 *DESCOBRIR PERFIS*',
        'Conheça um perfil por vez na tela exclusiva do PPP.',
        '',
        '━━━━━━━━━━━━',
        '*ABRIR A DESCOBERTA*',
        '▸ Entre na sua conta e toque em Buscar perfis.',
        PPP_SITE_URL,
        '',
        '━━━━━━━━━━━━',
        '*CARTÕES PUBLICADOS NOS GRUPOS*',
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

function montarMenuPrincipalPPP(P, aviso = '') {
  const linhas = [
    'Escolha uma opção:',
    '',
    '🪪 *1. CADASTRO E PERFIL*',
    'Cadastre pelo WhatsApp ou pelo site; edite seus dados na plataforma.',
    '↳ ' + P + 'menuppp 1',
    '↳ No privado do Tico: !regppp',
    PPP_SITE_URL,
    '',
    '🔎 *2. DESCOBRIR E MATCHES*',
    'Descubra perfis no site e consulte seus Matches.',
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

async function enviarMenuPPP(sock, msg, jid, texto, titulo, _interfaceOptions = {}, buttons = BOTOES_MENU_PPP) {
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

  if (!enviado) {
    await sock.sendMessage(jid, {
      text: '⚠️ Não foi possível abrir o menu PPP de forma interativa. Actualize o WhatsApp e tente novamente.',
    }, msg ? { quoted: msg } : {}).catch(error => {
      console.warn('[PPP] Não foi possível enviar o aviso:', error.message);
    });
  }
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
      montarMenuPrincipalPPP(P),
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
      montarMenuPrincipalPPP(P, aviso),
      '💘 PPP — MENU',
      interfaceOptions
    );
    return;
  }

  const linhas = [
    ...compactarLinhasComandos(parte.linhas, P),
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
