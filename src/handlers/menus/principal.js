'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const { getSock } = require('../extras/_shared');
const { isPrivateJid } = require('../../utils/identity/jid');
const {
  sendNativeFlowMenu,
  sendNativeFlowList,
  MENU_INTERACTION_IDS,
  buildMenuCategoryInteractionId,
  buildMenuOpenInteractionId,
} = require('../utilidade/play-interactive');
const { formatarData, formatarHora } = require('../../utils/tempo');
const CAMINHO_IMAGEM_TICO = path.resolve(__dirname, '../../../image/Tico_Perfil_Reveillon_2027.jpg');

const { CATEGORIAS, COMMANDS_SITE_URL } = require('../../config/tico-menu-categories');

function formatarTempoAtivo(segundos) {
  const total = Math.max(0, Math.floor(Number(segundos) || 0));
  const dias = Math.floor(total / 86400);
  const horas = Math.floor((total % 86400) / 3600);
  const minutos = Math.floor((total % 3600) / 60);
  const partes = [];
  if (dias) partes.push(dias + 'd');
  if (horas) partes.push(horas + 'h');
  if (minutos || !partes.length) partes.push(minutos + 'min');
  return partes.join(' ');
}

function obterResumoMenu(sock, agora = new Date()) {
  const data = formatarData(agora);
  const hora = formatarHora(agora, { second: '2-digit' });
  const online = Boolean(sock?.user || getSock()?.user);

  return [
    '📅 Data: ' + data,
    '🕒 Hora: ' + hora,
    '⏱️ Tempo ativo: ' + formatarTempoAtivo(process.uptime()),
    '🌐 Status: ' + (online ? 'Online' : 'Verificando conexão'),
    '',
    '🌺 *MENU PRINCIPAL* 🌺',
    'Selecione uma categoria.',
    '',
    'Documentação dos comandos: ' + COMMANDS_SITE_URL,
  ].join('\n');
}

async function carregarImagemTico() {
  try {
    return await fs.readFile(CAMINHO_IMAGEM_TICO);
  } catch (error) {
    console.warn('[menu] Não foi possível carregar Tico_Perfil_Reveillon_2027.jpg:', error.message);
    return null;
  }
}

async function avisarFalhaMenuInterativo(sock, jid, msg, contexto) {
  const texto = '⚠️ Não foi possível abrir ' + contexto +
    ' com a navegação interativa. Actualize o WhatsApp e tente novamente.';
  await sock.sendMessage(jid, { text: texto }, msg ? { quoted: msg } : {}).catch(error => {
    console.warn('[menu] Não foi possível enviar o aviso de falha:', error.message);
  });
}

async function enviarMenuPrincipalInterativo(sock, jid) {
  const imageBuffer = await carregarImagemTico();
  return sendNativeFlowMenu(sock, jid, {
    title: '🔥 TICO BOT 🔥',
    subtitle: isPrivateJid(jid)
      ? 'Uso privado gratuito, sem assinatura'
      : 'Assistente para grupos e comunidades',
    bodyText: obterResumoMenu(sock),
    footer: 'Tico Bot · Navegação interativa',
    imageBuffer,
    buttons: [
      { label: '📋 Categorias', id: MENU_INTERACTION_IDS.categories },
      { label: '💬 Falar com o Suporte', id: MENU_INTERACTION_IDS.support },
    ],
  });
}

async function enviarCategoriasInterativas(sock, jid, msg) {
  const rows = [
    ...CATEGORIAS.map(categoria => ({
      title: categoria.titulo,
      id: buildMenuCategoryInteractionId(categoria.id),
    })),
    { title: '🏠 Menu principal', id: MENU_INTERACTION_IDS.home },
  ];

  const enviado = await sendNativeFlowList(sock, jid, {
    title: '📋 CATEGORIAS DO TICO',
    subtitle: 'Selecione uma categoria',
    bodyText: 'Escolha uma área para consultar os menus disponíveis.',
    footer: 'Tico Bot · Menu principal',
    buttonTitle: 'Ver categorias',
    sections: [{ title: 'Categorias disponíveis', rows }],
  }).catch(error => {
    console.warn('[menu] Falha ao abrir as categorias interativas:', error.message);
    return false;
  });

  if (enviado) return true;

  await avisarFalhaMenuInterativo(sock, jid, msg, 'as categorias do Tico');
  return false;
}

async function enviarSubmenuCategoria(sock, jid, msg, slug) {
  const categoria = CATEGORIAS.find(item => item.id === slug);
  if (!categoria) return enviarCategoriasInterativas(sock, jid, msg);

  const rows = [
    ...categoria.menus.map(menu => ({
      title: menu.titulo,
      id: buildMenuOpenInteractionId(menu.comando),
    })),
    { title: '↩️ Voltar às categorias', id: MENU_INTERACTION_IDS.categories },
  ];

  const enviado = await sendNativeFlowList(sock, jid, {
    title: categoria.titulo,
    subtitle: 'Menus disponíveis',
    bodyText: 'Selecione o menu que deseja abrir.',
    footer: 'Tico Bot · Categorias',
    buttonTitle: 'Abrir menu',
    sections: [{ title: 'Opções', rows }],
  }).catch(error => {
    console.warn('[menu] Falha ao abrir o submenu:', error.message);
    return false;
  });

  if (enviado) return true;

  await avisarFalhaMenuInterativo(sock, jid, msg, 'o submenu de ' + categoria.titulo);
  return false;
}

async function enviarCentralSuporte(sock, jid, msg) {
  const enviado = await sendNativeFlowList(sock, jid, {
    title: '💬 SUPORTE DO TICO',
    subtitle: 'Atendimento e informações',
    bodyText: [
      'O Tico possui chamados de atendimento prioritário para responsáveis por grupos com Tico VIP ativo.',
      '',
      'No privado, use /bug, /suporte, /sugerir ou /avaliar de 1 a 5. Consulte /meuschamados e /chamado seguido do código.',
      'Consulte também os benefícios e os planos disponíveis.',
    ].join('\n'),
    footer: 'Tico Bot · Central de suporte',
    buttonTitle: 'Opções de suporte',
    sections: [{
      title: 'Atendimento',
      rows: [
        { title: '👑 Benefícios e suporte VIP', id: MENU_INTERACTION_IDS.supportVip },
        { title: '💳 Consultar planos', id: MENU_INTERACTION_IDS.supportPlans },
        { title: '↩️ Voltar ao menu principal', id: MENU_INTERACTION_IDS.home },
      ],
    }],
  }).catch(error => {
    console.warn('[menu] Falha ao abrir a central de suporte:', error.message);
    return false;
  });

  if (enviado) return true;

  await avisarFalhaMenuInterativo(sock, jid, msg, 'a central de suporte');
  return false;
}

async function handleMenu(sock, msg, jid, caption, getPrefix, _author, _interfaceOptions = {}) {
  const argumentos = String(caption || '').trim().split(/\s+/).slice(1);
  const acao = String(argumentos[0] || '').toLowerCase();
  const slug = String(argumentos[1] || '').toLowerCase();

  if (!acao) {
    // O mesmo cartão Native Flow, com imagem e dois botões, é usado em grupos e privados.
    const enviado = await enviarMenuPrincipalInterativo(sock, jid).catch(error => {
      console.warn('[menu] Falha ao enviar o cartão principal interativo:', error.message);
      return false;
    });
    if (!enviado) await avisarFalhaMenuInterativo(sock, jid, msg, 'o menu principal');
    return;
  }

  if (acao === 'categorias') {
    await enviarCategoriasInterativas(sock, jid, msg);
    return;
  }
  if (acao === 'categoria') {
    await enviarSubmenuCategoria(sock, jid, msg, slug);
    return;
  }
  if (acao === 'suporte') {
    await enviarCentralSuporte(sock, jid, msg);
    return;
  }

  await enviarCategoriasInterativas(sock, jid, msg);
}

module.exports = {
  handleMenu,
  _helpers: {
    formatarTempoAtivo,
    obterResumoMenu,
    CATEGORIAS,
  },
};
