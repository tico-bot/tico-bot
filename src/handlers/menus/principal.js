'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { version } = require('../../../package.json');

const { getSock } = require('../extras/_shared');
const { sendNativeFlowMenu, sendNativeFlowList } = require('../utilidade/play-interactive');
const { formatarData, formatarHora } = require('../../utils/tempo');
const CAMINHO_IMAGEM_TICO = path.resolve(__dirname, '../../../TicoNatal2.png');

const CATEGORIAS = Object.freeze([
  {
    id: 'stickers',
    titulo: '🎨 Figurinhas & Efeitos',
    menus: [
      { titulo: 'Figurinhas', comando: 'menufig' },
      { titulo: 'Efeitos de imagem', comando: 'menuefeitos' },
      { titulo: 'Alteradores de mídia', comando: 'alteradores' },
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
      { titulo: 'Jogos & brincadeiras', comando: 'menujogos' },
      { titulo: 'Pega, Pensa ou Passa', comando: 'menuppp' },
    ],
  },
  {
    id: 'economy',
    titulo: '💰 Economia & Mercado',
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
    titulo: '💑 Relações & Família',
    menus: [
      { titulo: 'Relacionamentos', comando: 'menucasal' },
      { titulo: 'Aniversários', comando: 'menuaniversario' },
      { titulo: 'Filhos', comando: 'menufilho' },
    ],
  },
  {
    id: 'tools',
    titulo: '🔧 Utilidades & Perfil',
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
  const data = formatarData(agora);
  const hora = formatarHora(agora, { second: '2-digit' });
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

function obterResumoMenuGratis(sock, prefixo = '!') {
  const linhas = obterResumoMenu(sock).split('\n');
  linhas.splice(-2, 2);
  linhas.push(
    '🎨 *MODO GRÁTIS*',
    'Este grupo tem acesso aos dois comandos de figurinhas:',
    prefixo + 'sa — Figurinha em áudio.',
    prefixo + 's — Figurinha.',
  );
  return linhas.join('\n');
}

async function enviarMenuGratisInterativo(sock, jid, getPrefix) {
  let prefixo = '!';
  try {
    const configurado = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
    if (typeof configurado === 'string' && configurado.trim()) prefixo = configurado.trim();
  } catch (error) {
    console.warn('[menu] Não foi possível obter o prefixo do grupo:', error.message);
  }

  const imageBuffer = await carregarImagemTico();
  return sendNativeFlowMenu(sock, jid, {
    title: '🔥 TICO BOT 🔥',
    subtitle: 'Modo gratuito · 2 comandos',
    bodyText: obterResumoMenuGratis(sock, prefixo),
    footer: 'Tico Bot · Acesso gratuito',
    imageBuffer,
    buttons: [
      { label: prefixo + 'sa · Áudio', id: 'tico:menu:free:sa' },
      { label: prefixo + 's · Figurinha', id: 'tico:menu:free:s' },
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

  await avisarFalhaMenuInterativo(sock, jid, msg, 'as categorias do Tico');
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

  await avisarFalhaMenuInterativo(sock, jid, msg, 'a central de suporte');
  return false;
}

async function handleMenu(sock, msg, jid, caption, getPrefix, _author, _interfaceOptions = {}) {
  if (_interfaceOptions.modoGratis === true) {
    const enviado = await enviarMenuGratisInterativo(sock, jid, getPrefix).catch(error => {
      console.warn('[menu] Falha ao enviar o menu do modo grátis:', error.message);
      return false;
    });
    if (!enviado) await avisarFalhaMenuInterativo(sock, jid, msg, 'o menu do modo grátis');
    return;
  }
  const argumentos = String(caption || '').trim().split(/\s+/).slice(1);
  const acao = String(argumentos[0] || '').toLowerCase();
  const slug = String(argumentos[1] || '').toLowerCase();

  if (!acao) {
    // O menu principal mantém Native Flow tanto no privado como nos grupos.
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
    obterResumoMenuGratis,
    enviarMenuGratisInterativo,
    CATEGORIAS,
  },
};
