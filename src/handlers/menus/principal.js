'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { version } = require('../../../package.json');
const { obterPrefixo, enviarMenu, enviarMenuComandos } = require('./helpers');
const { criarTextoMenuTradicional } = require('./principal-tradicional');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');
const { getSock } = require('../extras/_shared');
const { sendNativeFlowMenu, sendNativeFlowList } = require('../utilidade/play-interactive');

const FUSO_HORARIO = 'America/Cuiaba';
const CAMINHO_IMAGEM_TICO = path.resolve(__dirname, '../../../TicoNatal2.png');

const CATEGORIAS = Object.freeze([
  {
    id: 'stickers',
    titulo: '🎨 Figurinhas & Efeitos',
    menus: [
      { titulo: 'Figurinhas', comando: 'menufig' },
      { titulo: 'Efeitos de imagem', comando: 'menuefeitos' },
      { titulo: 'Alteradores de áudio e vídeo', comando: 'alteradores' },
    ],
  },
  {
    id: 'admin',
    titulo: '🛡️ Administração',
    menus: [{ titulo: 'Administração do grupo', comando: 'menuadm' }],
  },
  {
    id: 'games',
    titulo: '🎮 Diversão & Jogos',
    menus: [
      { titulo: 'Jogos e quizzes', comando: 'menujogos' },
      { titulo: 'Brincadeiras', comando: 'brincadeiras' },
      { titulo: 'Pega, Pensa ou Passa', comando: 'menuppp' },
    ],
  },
  {
    id: 'economy',
    titulo: '💰 Economia & Marketplace',
    menus: [
      { titulo: 'Economia em Prata', comando: 'menuprata' },
      { titulo: 'Marketplace', comando: 'menumarket' },
      { titulo: 'Sistema de roubo', comando: 'menuroubar' },
      { titulo: 'Sistema de segurança', comando: 'menusec' },
    ],
  },
  {
    id: 'pets',
    titulo: '🐾 Pets & Modos',
    menus: [
      { titulo: 'Tico Pets', comando: 'menupet' },
      { titulo: 'Modo medieval', comando: 'menumediev' },
    ],
  },
  {
    id: 'relationships',
    titulo: '💑 Relacionamentos & Família',
    menus: [
      { titulo: 'Relacionamentos', comando: 'menucasal' },
      { titulo: 'Aniversários', comando: 'menuaniversario' },
      { titulo: 'Filhos', comando: 'menufilho' },
    ],
  },
  {
    id: 'tools',
    titulo: '🔧 Utilidades & Serviços',
    menus: [
      { titulo: 'Utilidades e perfil', comando: 'menuutil' },
      { titulo: 'Empregos', comando: 'menuwork' },
      { titulo: 'Tico VIP', comando: 'menuvip' },
      { titulo: 'Meu painel', comando: 'meupainel' },
    ],
  },
  {
    id: 'downloads',
    titulo: '📥 Downloads & Mídia',
    menus: [{ titulo: 'Downloads', comando: 'menubaixar' }],
  },
  {
    id: 'football',
    titulo: '⚽ Futebol',
    menus: [{ titulo: 'Menu de futebol', comando: 'menufutebol' }],
  },
]);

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
  const data = agora.toLocaleDateString('pt-BR', {
    timeZone: FUSO_HORARIO,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const hora = agora.toLocaleTimeString('pt-BR', {
    timeZone: FUSO_HORARIO,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const online = Boolean(sock?.user || getSock()?.user);

  return [
    '📅 Data: ' + data,
    '🕒 Hora: ' + hora,
    '⏱️ Tempo ativo: ' + formatarTempoAtivo(process.uptime()),
    '🌐 Status: ' + (online ? 'Online' : 'Verificando conexão'),
    '🏷️ Versão: ' + version,
    '',
    '🌺 *MENU PRINCIPAL* 🌺',
    'Selecione uma categoria.',
  ].join('\n');
}

async function carregarImagemTico() {
  try {
    return await fs.readFile(CAMINHO_IMAGEM_TICO);
  } catch (error) {
    console.warn('[menu] Não foi possível carregar TicoNatal2.png:', error.message);
    return null;
  }
}

async function enviarMenuPrincipalInterativo(sock, jid) {
  const imageBuffer = await carregarImagemTico();
  return sendNativeFlowMenu(sock, jid, {
    title: '🔥 TICO BOT 🔥',
    subtitle: 'Assistente para grupos e comunidades',
    bodyText: obterResumoMenu(sock),
    footer: 'Tico Bot · Navegação interativa',
    imageBuffer,
    buttons: [
      { label: '📋 Categorias', id: 'tico:menu:categories' },
      { label: '💬 Falar com o Suporte', id: 'tico:menu:support' },
    ],
  });
}

async function enviarCategoriasInterativas(sock, jid, msg) {
  const rows = [
    ...CATEGORIAS.map(categoria => ({
      title: categoria.titulo,
      id: 'tico:menu:category:' + categoria.id,
    })),
    { title: '🏠 Menu principal', id: 'tico:menu:home' },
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

  const texto = [
    '📋 *CATEGORIAS DO TICO*',
    '',
    ...CATEGORIAS.map(categoria => '▸ ' + categoria.titulo + ' — /menu categoria ' + categoria.id),
    '',
    '▸ /menu — voltar ao menu principal',
  ].join('\n');
  await enviarMenuComandos(sock, msg, jid, texto, '📋 CATEGORIAS DO TICO');
  return false;
}

async function enviarSubmenuCategoria(sock, jid, msg, slug) {
  const categoria = CATEGORIAS.find(item => item.id === slug);
  if (!categoria) return enviarCategoriasInterativas(sock, jid, msg);

  const rows = [
    ...categoria.menus.map(menu => ({
      title: menu.titulo,
      id: 'tico:menu:open:' + menu.comando,
    })),
    { title: '↩️ Voltar às categorias', id: 'tico:menu:categories' },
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

  const texto = [
    categoria.titulo,
    '',
    ...categoria.menus.map(menu => '▸ /' + menu.comando),
    '',
    '▸ /menu — voltar ao menu principal',
  ].join('\n');
  await enviarMenuComandos(sock, msg, jid, texto, categoria.titulo);
  return false;
}

async function enviarCentralSuporte(sock, jid, msg) {
  const enviado = await sendNativeFlowList(sock, jid, {
    title: '💬 SUPORTE DO TICO',
    subtitle: 'Atendimento e informações',
    bodyText: [
      'O Tico possui chamados de atendimento prioritário para responsáveis por grupos com Tico VIP ativo.',
      '',
      'Para abrir um chamado, use /suportevip seguido da descrição do problema no privado.',
      'Consulte também os benefícios e os planos disponíveis.',
    ].join('\n'),
    footer: 'Tico Bot · Central de suporte',
    buttonTitle: 'Opções de suporte',
    sections: [{
      title: 'Atendimento',
      rows: [
        { title: '👑 Benefícios e suporte VIP', id: 'tico:menu:support:vip' },
        { title: '💳 Consultar planos', id: 'tico:menu:support:plans' },
        { title: '↩️ Voltar ao menu principal', id: 'tico:menu:home' },
      ],
    }],
  }).catch(error => {
    console.warn('[menu] Falha ao abrir a central de suporte:', error.message);
    return false;
  });

  if (enviado) return true;

  await enviarMenu(sock, msg, jid, [
    '💬 *SUPORTE DO TICO*',
    '',
    'O atendimento por chamado está disponível como benefício prioritário do Tico VIP.',
    'No privado, use /suportevip <mensagem> para solicitar atendimento, caso seu grupo tenha VIP ativo.',
    '',
    '▸ /menuvip',
    '▸ /planos',
  ].join('\n'), '💬 SUPORTE DO TICO');
  return false;
}

async function handleMenu(sock, msg, jid, caption, getPrefix, author, interfaceOptions = {}) {
  const P = obterPrefixo(jid, getPrefix);

  if (interfaceOptions?.modoInterface === 'interativo') {
    const argumentos = String(caption || '').trim().split(/\s+/).slice(1);
    const acao = String(argumentos[0] || '').toLowerCase();
    const slug = String(argumentos[1] || '').toLowerCase();

    if (!acao) {
      const enviado = await enviarMenuPrincipalInterativo(sock, jid).catch(error => {
        console.warn('[menu] Falha ao enviar o cartão principal interativo:', error.message);
        return false;
      });
      if (enviado) return;
    } else if (acao === 'categorias') {
      await enviarCategoriasInterativas(sock, jid, msg);
      return;
    } else if (acao === 'categoria') {
      await enviarSubmenuCategoria(sock, jid, msg, slug);
      return;
    } else if (acao === 'suporte') {
      await enviarCentralSuporte(sock, jid, msg);
      return;
    }
  }

  const menu = criarTextoMenuTradicional(P, CATEGORIAS);
  await enviarMensagemSemCartao(sock, jid, { text: menu }, msg ? { quoted: msg } : {});
}

module.exports = {
  handleMenu,
  _helpers: {
    formatarTempoAtivo,
    obterResumoMenu,
    CATEGORIAS,
  },
};
