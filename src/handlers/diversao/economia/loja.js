'use strict';
const {petsLegadoAtivo,comandoPetLegado,mensagemPetLegado,itemPetLegado}=require('../../../config/tico-creatures/legado');

const path = require('path');
const Usuario       = require(path.join(__dirname, '..', '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { getCarteira, alterarGold, comprarComGold, venderComGold, formatarSaldo } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const republicaEconomia = require('../../republica/economia');
const { getSenderJid, resolveGlobalId, resolveUserFromMsg, extrairNumero, resolveDisplayName, normalizarJidUsuario } = require(path.join(__dirname, '..', '..', '..', 'utils', 'identity'));
const { ITENS_LOJA } = require(path.join(__dirname, '..', '..', '..', 'config', 'economia'));

// Safe lazy fallback if pesca config is missing
let VARAS_PESCA = {}, ISCAS = {};
try {
  const pescaModule = require(path.join(__dirname, '..', 'pesca'));
  VARAS_PESCA = pescaModule.VARAS_PESCA || {};
  ISCAS = pescaModule.ISCAS || {};
} catch (error) {
  logError('loja', error, 'Configurações de pesca indisponíveis; vara/isca não serão listadas');
}

const { resolverItemKey } = require('./_shared');
const { extrairArgumentosComando } = require('../../../utils/commandItem');
const { formatWalletAmount, getWalletBalance } = require('../../../utils/carteira/wallet');
const { logError } = require('../../../utils/logging');

async function getMoneyFormatter(msg) {
  const userId = normalizarJidUsuario(resolveUserFromMsg(msg));
  const wallet = await getWalletBalance(userId);
  return amount => formatWalletAmount(amount, wallet);
}

async function moedaDaConta() {
  return null; // Este bot usa somente a carteira local.
}

const crypto = require('node:crypto');
const { sendNativeFlowMenu, sendNativeFlowList } = require('../../utilidade/play-interactive');
const { escolherAvisoInterativo } = require('../../utilidade/avisos-interativos');

const CATEGORIAS_LOJA_INTERATIVA = Object.freeze({
  food: {
    titulo: '🍔 LOJA DE COMIDA',
    descricao: 'Alimentos e bebidas disponíveis para compra.',
    itens: ['pizza', 'hamburger', 'frango', 'picanha', 'chocolate', 'bolo', 'refrigerante', 'cerveja'],
  },
  pets: {
    titulo: '🐾 LOJA DE PETS',
    descricao: 'Comida, brinquedos, medicamentos, bolas e acessórios.',
    itens: [
      'racao', 'racaopremium', 'carnefresh', 'peixe', 'leite',
      'bolinha', 'pelucia', 'corda', 'disco', 'casabrinquedo',
      'remedio', 'vacina', 'shampoo', 'sabonete',
      'pokebola', 'superbola', 'ultrabola',
      'coleira', 'coleiraouro', 'bandana', 'coroa',
    ],
  },
  family: {
    titulo: '👨‍👩‍👧‍👦 LOJA DA FAMÍLIA',
    descricao: 'Alimentos e brinquedos para os filhos.',
    itens: [
      'papinha', 'leiteinfantil', 'frutas', 'sopa', 'refeicao',
      'blocos', 'bolainfantil', 'boneca', 'peluciafamilia', 'livroinfantil',
    ],
  },
  couple: {
    titulo: '💕 LOJA DE CASAL',
    descricao: 'Presentes românticos e acessórios para o casal.',
    itens: ['flores', 'carta', 'morango', 'urso', 'caixa', 'anel', 'garrafa', 'perfume', 'vela'],
  },
  tech: {
    titulo: '💻 LOJA DE TECNOLOGIA',
    descricao: 'Equipamentos e acessórios tecnológicos.',
    itens: ['notebook', 'pcgamerlegendario', 'celular', 'smartphonebasico', 'mousegamer', 'monitor24', 'fonesemfio', 'ssd1tb'],
  },
});

const CATEGORIAS_LOJA_CASAL = Object.freeze({
  '🎁 PRESENTES ROMÂNTICOS': ['flores', 'carta', 'morango', 'urso', 'caixa'],
  '💎 JOIAS': ['anel'],
  '🍷 BEBIDAS E GOURMET': ['garrafa', 'perfume'],
  '🕯️ EXPERIÊNCIAS ROMÂNTICAS': ['vela'],
});

const comprasInterativasPendentes = new Map();
const TEMPO_CONFIRMACAO_COMPRA_MS = 90 * 1000;

async function handleMenuLojaInterativo(sock, msg, jid, getPrefix) {
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const enviado = await sendNativeFlowList(sock, jid, {
    title: '🛒 LOJA TICO',
    subtitle: 'Categorias de produtos',
    bodyText: [
      '🛍️ *BEM-VINDO À LOJA DO TICO!*',
      '',
      '📂 Escolha uma categoria para ver os produtos disponíveis e os respectivos preços.',
      '',
      '🧾 *COMO FUNCIONA A COMPRA*',
      '1. Seleccione uma categoria e depois um produto.',
      '2. Confira o preço e a confirmação apresentada pelo Tico.',
      '3. Só toque em *Confirmar compra* quando realmente quiser comprar. O saldo não é debitado ao apenas abrir as listas.',
      '',
      '📦 *INVENTÁRIO:* ' + P + 'inventario — consultar os itens que já possui.',
      '💰 *COMPRAR POR COMANDO:* ' + P + 'buy <item>.',
      '💸 *VENDER:* ' + P + 'vender <item>.',
      '',
      ...(petsLegadoAtivo()?[]:['🐉 Criaturas: '+P+'lojacriatura']),
      'Nenhum produto é comprado nesta etapa. A escolha da categoria apenas abre o catálogo.',
    ].join('\n'),
    footer: 'Tico Loja · Escolhe uma categoria para continuar',
    buttonTitle: 'Explorar categorias',
    sections: [{
      title: 'Categorias',
      rows: [
        { title: '🍔 Comida', description: 'Alimentos e bebidas', id: 'tico:shop:category:food' },
        ...(petsLegadoAtivo()?[{ title: '🐾 Pets', description: 'Cuidados e acessórios', id: 'tico:shop:category:pets' }]:[]),
        { title: '👨‍👩‍👧‍👦 Família', description: 'Alimentos e brinquedos infantis', id: 'tico:shop:category:family' },
        { title: '💕 Casal', description: 'Presentes e acessórios', id: 'tico:shop:category:couple' },
        { title: '💻 Tecnologia', description: 'Equipamentos e acessórios', id: 'tico:shop:category:tech' },
      ],
    }],
  }).catch(error => {
    console.warn('[loja] Não foi possível abrir as categorias interactivas:', error.message);
    return false;
  });
  if (enviado) return true;
  return false;
}

function obterIdentidadeCompraInterativa(msg) {
  return normalizarJidUsuario(resolveUserFromMsg(msg));
}

function limparComprasInterativasExpiradas() {
  const agora = Date.now();
  for (const [token, pedido] of comprasInterativasPendentes) {
    if (pedido.expiraEm <= agora) comprasInterativasPendentes.delete(token);
  }
}

async function handleLojaCategoria(sock, msg, jid, categoria, pagina = 1, getPrefix, interfaceOptions = {}) {
  if(categoria==='pets'&&!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('lojapet')},{quoted:msg});
  if (interfaceOptions?.modoInterface !== 'interativo') {
    return sock.sendMessage(jid, {
      text: 'Use /loja para consultar as categorias disponíveis.',
    }, { quoted: msg });
  }

  const config = CATEGORIAS_LOJA_INTERATIVA[categoria];
  if (!config) return sock.sendMessage(jid, { text: '⚠️ Categoria de loja inválida.' }, { quoted: msg });

  const formatMoney = await getMoneyFormatter(msg);
  const itens = config.itens.map(key => ({ key, item: ITENS_LOJA[key] })).filter(entry => entry.item);
  const totalPaginas = Math.max(1, Math.ceil(itens.length / 9));
  const paginaSegura = Math.min(totalPaginas, Math.max(1, Number(pagina) || 1));
  const inicio = (paginaSegura - 1) * 9;
  const selecionados = itens.slice(inicio, inicio + 9);
  const rows = selecionados.map(({ key, item }) => ({
    title: String(item.nome).slice(0, 24),
    description: 'Preço: ' + formatMoney(item.preco),
    id: 'tico:shop:item:' + key,
  }));

  if (paginaSegura < totalPaginas) {
    rows.push({
      title: '➡️ Ver mais itens',
      description: 'Página ' + (paginaSegura + 1) + ' de ' + totalPaginas,
      id: 'tico:shop:category:' + categoria + ':' + (paginaSegura + 1),
    });
  }

  const enviado = await sendNativeFlowList(sock, jid, {
    title: config.titulo,
    subtitle: 'Página ' + paginaSegura + ' de ' + totalPaginas,
    bodyText: [
      config.descricao,
      '',
      '🛍️ *PRODUTOS E PREÇOS*',
      'Cada opção mostra o nome do produto e o valor cobrado em Pratas.',
      'Seleccione um item para abrir a confirmação da compra.',
      '',
      '💳 *SEGURANÇA DA COMPRA*',
      '• Escolher um produto não desconta o saldo.',
      '• O Tico apresenta o preço antes de concluir.',
      '• A compra só é realizada depois de tocar em *Confirmar compra*.',
      '• Pode cancelar sem gastar Pratas.',
      '',
      '📦 Consulte os seus itens com *' + (typeof getPrefix === 'function' ? getPrefix(jid) : '!') + 'inventario*.',
      '🧾 Também pode comprar por comando usando *buy <item>*.',
      'Página ' + paginaSegura + ' de ' + totalPaginas + '.',
    ].join('\n'),
    footer: 'Tico Loja · Nenhuma compra sem confirmação',
    buttonTitle: 'Ver produtos',
    sections: [{ title: 'Produtos disponíveis', rows }],
  }).catch(error => {
    console.warn('[loja] Não foi possível enviar a lista interactiva:', error.message);
    return false;
  });

  if (enviado) return true;

  const prefixoAtual = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const texto = [
    config.titulo,
    '',
    ...selecionados.map(({ item }) => '• ' + item.nome + ' — ' + formatMoney(item.preco) + '\n  ' + prefixoAtual + 'buy ' + item.nome.replace(/^[^\p{L}\p{N}]+/u, '')),
    '',
    'Página ' + paginaSegura + ' de ' + totalPaginas,
    paginaSegura < totalPaginas ? 'Use ' + prefixoAtual + 'ticoloja-categoria ' + categoria + ' ' + (paginaSegura + 1) : '',
  ].filter(Boolean).join('\n');
  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
  return false;
}

async function handleSelecionarItemLoja(sock, msg, jid, itemKey, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface !== 'interativo') return;
  const item = ITENS_LOJA[String(itemKey || '').toLowerCase()];
  if (!item) return sock.sendMessage(jid, { text: '⚠️ Este produto não está mais disponível.' }, { quoted: msg });

  if(itemPetLegado(item)&&!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('lojapet')},{quoted:msg});
  const userId = obterIdentidadeCompraInterativa(msg);
  if (!userId) return sock.sendMessage(jid, { text: '⚠️ Não consegui identificar quem iniciou a compra.' }, { quoted: msg });

  limparComprasInterativasExpiradas();
  const token = crypto.randomBytes(8).toString('hex');
  comprasInterativasPendentes.set(token, {
    userId,
    groupId: jid,
    itemKey: String(itemKey).toLowerCase(),
    expiraEm: Date.now() + TEMPO_CONFIRMACAO_COMPRA_MS,
    avisosInterativos: new Set(),
  });

  const carteiraAtual = await getWalletBalance(userId).catch(() => null);
  const enviado = await sendNativeFlowMenu(sock, jid, {
    title: '🛒 CONFIRMAR COMPRA',
    subtitle: 'Tico Loja · Confirmação necessária',
    bodyText: [
      '🛍️ *RESUMO DO PEDIDO*',
      'Produto: *' + item.nome + '*',
      'Preço: *' + formatWalletAmount(item.preco, carteiraAtual || {}) + '*',
      '',
      'Confere o produto e o valor antes de decidir.',
      '',
      '✅ *CONFIRMAR COMPRA* — autoriza o Tico a concluir a compra e debitar o valor indicado.',
      '❌ *CANCELAR* — fecha o pedido sem debitar Pratas.',
      '',
      'A selecção do produto ainda não é uma compra. Só a confirmação conclui a operação.',
      'Este pedido fica disponível durante 90 segundos.',
    ].join('\n'),
    footer: 'Tico Loja · Confirme apenas se deseja comprar',
    buttons: [
      { label: '✅ Confirmar compra', id: 'tico:shop:confirm:' + token },
      { label: 'Cancelar', id: 'tico:shop:cancel:' + token },
    ],
  }).catch(error => {
    console.warn('[loja] Não foi possível enviar a confirmação interactiva:', error.message);
    return false;
  });

  if (!enviado) {
    await sock.sendMessage(jid, {
      text: '🛒 *' + item.nome + '* — ' + item.preco + ' Pratas\nConfirma escrevendo /buy ' + item.nome.replace(/^[^\p{L}\p{N}]+/u, '') + '.',
    }, { quoted: msg });
  }
}

async function handleConfirmarCompraInterativa(sock, msg, jid, token, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface !== 'interativo') return;
  const pedido = comprasInterativasPendentes.get(String(token || '').toLowerCase());
  const userId = obterIdentidadeCompraInterativa(msg);

  if (!pedido || pedido.expiraEm <= Date.now() || pedido.groupId !== jid) {
    if (pedido?.expiraEm <= Date.now()) comprasInterativasPendentes.delete(String(token).toLowerCase());
    return sock.sendMessage(jid, {
      text: '⌛ Esta confirmação expirou. Abre novamente a loja para iniciar outra compra.',
    }, { quoted: msg });
  }
  if (pedido.userId !== userId) {
    pedido.avisosInterativos ||= new Set();
    if (!pedido.avisosInterativos.has(userId)) {
      pedido.avisosInterativos.add(userId);
      const aviso = escolherAvisoInterativo([
        '😅 Ei, mãozinha curiosa! Essa compra foi iniciada por outra pessoa. Cada um com o seu carrinho, combinado? 🛒',
        '🛍️ Opa, esse carrinho já tem dono! Deixa quem começou a compra confirmar os próprios produtos. 😉',
        '😂 Fiscal de compras detectado! Essa confirmação pertence a quem escolheu o item. Vai espiar outra prateleira!',
        '🧾 Essa maquininha está reservada! Só quem iniciou a compra pode confirmar o pagamento. 💳',
        '👀 A curiosidade está liberada; o botão de comprar, não! Esse pedido é de outra pessoa. 🛒',
      ], pedido.ultimoAvisoInterativo);
      pedido.ultimoAvisoInterativo = aviso;
      return sock.sendMessage(jid, { text: aviso }, { quoted: msg });
    }
    return;
  }

  comprasInterativasPendentes.delete(String(token).toLowerCase());
  const item = ITENS_LOJA[pedido.itemKey];
  if (!item) return sock.sendMessage(jid, { text: '⚠️ Este produto já não está disponível.' }, { quoted: msg });
  return handleComprar(sock, msg, jid, 'buy ' + item.nome.replace(/^[^\p{L}\p{N}]+/u, ''));
}

async function handleCancelarCompraInterativa(sock, msg, jid, token, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface !== 'interativo') return;
  const chave = String(token || '').toLowerCase();
  const pedido = comprasInterativasPendentes.get(chave);
  const userId = obterIdentidadeCompraInterativa(msg);
  if (!pedido || pedido.groupId !== jid) {
    return sock.sendMessage(jid, { text: 'Esta confirmação já não está disponível.' }, { quoted: msg });
  }
  if (pedido.userId !== userId) {
    pedido.avisosInterativos ||= new Set();
    if (!pedido.avisosInterativos.has(userId)) {
      pedido.avisosInterativos.add(userId);
      const aviso = escolherAvisoInterativo([
        '😅 Opa! Esse carrinho tem dono. O botão de cancelar é só para quem iniciou a compra!',
        '🛒 Calma aí! Não é preciso cancelar a compra dos outros. O carrinho pertence a quem escolheu o item! 😂',
        '🚫 Cancelamento não é votação pública! Só o responsável pelo pedido pode usar esse botão. 😉',
        '👀 Achaste um carrinho abandonado? Ainda não! O dono é que decide se fica ou sai da loja. 🛍️',
        '🤭 Esse botão de cancelar não é para visitantes. Deixa o comprador decidir o destino do carrinho!',
      ], pedido.ultimoAvisoInterativo);
      pedido.ultimoAvisoInterativo = aviso;
      return sock.sendMessage(jid, { text: aviso }, { quoted: msg });
    }
    return;
  }
  comprasInterativasPendentes.delete(chave);
  return sock.sendMessage(jid, { text: '✅ Compra cancelada. Nenhum valor foi debitado.' }, { quoted: msg });
}

// !prata
async function handleGold(sock, msg, jid, getPrefix, contactNames) {
  const userIdRaw = getSenderJid(msg);
  const userId    = normalizarJidUsuario(resolveGlobalId(userIdRaw));
  const idGrupo   = jid;

  try {
    const carteira  = await getCarteira(userId, idGrupo);
    const gold      = carteira?.gold ?? 0;
    const saldoFormatado = formatWalletAmount(gold, carteira);
    const numero    = userId.split('@')[0];
    // msg.pushName é o nome de exibição que o próprio WhatsApp já manda em
    // toda mensagem — funciona mesmo antes do evento contacts.upsert chegar.
    const userName  = await resolveDisplayName(userIdRaw, sock, contactNames, { preferredName: msg.pushName, fallback: numero });

    let status = '🪨 Pobre';
    if (gold >= 1000)     status = '💰 Rico';
    else if (gold >= 500) status = '💵 Abastado';
    else if (gold >= 100) status = '💴 Confortável';

    const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
    const texto =
      `💰 *SALDO DA CONTA* 💰\n\n` +
      `👤 *${userName}*\n` +
      `💵 Saldo ${carteira?.walletLinked ? 'da conta' : 'neste grupo'}: *${saldoFormatado}*\n` +
      `📊 Status: ${status}\n\n` +
      `━━━━━━━━━━━━━━━━\n` +
      `*FORMAS DE GANHAR:*\n` +
      `  📋 Missões: ${P}missao\n` +
      `  ⛏️ Garimpar: ${P}garimpar\n` +
      `  🎲 Apostar: ${P}apostar <valor>\n\n` +
      `*FORMAS DE GASTAR:*\n` +
      `  🛒 Loja: ${P}loja\n` +
      `  🎁 Comprar: ${P}comprar <item>\n` +
      `  💸 PIX: ${P}pix @pessoa <valor>`;

    await sock.sendMessage(jid, { text: texto }, { quoted: msg });
  } catch (e) {
    console.error('⚠️ Erro handleGold:', e.message);
    await sock.sendMessage(jid, { text: '⚠️ Erro ao buscar saldo!' }, { quoted: msg });
  }
}

// !loja
async function handleLoja(sock, msg, jid, getPrefix, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface === 'interativo') {
    const enviado = await handleMenuLojaInterativo(sock, msg, jid, getPrefix);
    if (enviado) return;
  }
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const texto =
    `🛒 *LOJA Tico* 🛒\n\n` +
    `📂 *CATEGORIAS DISPONÍVEIS*\n\n` +
    `🍔 *COMIDA* → ${P}lojafood\n` +
    (petsLegadoAtivo()?'🐾 *PETS* → '+P+'lojapet\n':'🐉 *CRIATURAS* → '+P+'lojacriatura\n') +
    `👨‍👩‍👧‍👦 *FAMÍLIA* → ${P}lojafamilia\n` +
    `💕 *CASAL* → ${P}lojacasal\n` +
    `💻 *TECNOLOGIA* → ${P}lojatec\n` +
    `🎣 *VARAS DE PESCA* → ${P}lojavara\n` +
    `🪱 *ISCAS* → ${P}lojaisca\n\n` +
    `━━━━━━━━━━━━━━━━\n` +
    `*COMO COMPRAR?*\n  ${P}buy <nome_item>\n\n` +
    `*SEUS ITENS?*\n  ${P}inventario\n\n` +
    `*VENDER ITENS?*\n  ${P}vender <item>`;

  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

// !lojafood
async function handleLojaFood(sock, msg, jid, getPrefix, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface === 'interativo') return handleLojaCategoria(sock, msg, jid, 'food', 1, getPrefix, interfaceOptions);
  const formatMoney = await getMoneyFormatter(msg);
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const currencyInfo = await moedaDaConta(msg);
  const categorias = {
    '🍕 PRINCIPAIS': ['pizza', 'hamburger', 'frango', 'picanha'],
    '🍫 DOCES':      ['chocolate', 'bolo'],
    '🥤 BEBIDAS':    ['refrigerante', 'cerveja'],
  };

  let texto = `🍔 ═══ LOJA DE COMIDA ═══ 🍔\n*ITENS DISPONÍVEIS:*\n`;
  for (const [cat, keys] of Object.entries(categorias)) {
    texto += `\n${cat}\n`;
    for (const k of keys) {
      const item = ITENS_LOJA[k];
      if (item) {
        texto += `  🍽️ ${item.nome} — *${formatMoney(item.preco)}*\n`;
        texto += `    └ Comprar: \`${P}buy ${item.nome.replace(/^[^\p{L}\p{N}]+/u, '')}\`\n`;
      }
    }
  }
  texto +=
    `━━━━━━━━━━━━━━━━\n` +
    `*COMANDOS:*\n` +
    `  ${P}buy <item>      — Comprar item\n` +
    `  ${P}inventario      — Ver seus itens\n` +
    `  ${P}vender <item>   — Vender item`;

  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

// !lojapet
async function handleLojaPet(sock, msg, jid, getPrefix, interfaceOptions = {}) {
  if(!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('lojapet')},{quoted:msg});

  if (interfaceOptions?.modoInterface === 'interativo') return handleLojaCategoria(sock, msg, jid, 'pets', 1, getPrefix, interfaceOptions);
  const formatMoney = await getMoneyFormatter(msg);
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const currencyInfo = await moedaDaConta(msg);
  const categorias = {
    '🦴 COMIDAS':      ['racao', 'racaopremium', 'carnefresh', 'peixe', 'leite'],
    '🎾 BRINQUEDOS':   ['bolinha', 'pelucia', 'corda', 'disco', 'casabrinquedo'],
    '💊 MEDICAMENTOS': ['remedio', 'vacina', 'shampoo', 'sabonete'],
    '🎯 BOLAS DE CAPTURA': ['pokebola', 'superbola', 'ultrabola'],
    '🎀 ACESSÓRIOS':   ['coleira', 'coleiraouro', 'bandana', 'coroa'],
  };

  let texto = `🐾 ═══ LOJA DE PETS ═══ 🐾\n*ITENS DISPONÍVEIS:*\n`;
  for (const [cat, keys] of Object.entries(categorias)) {
    texto += `\n${cat}\n`;
    for (const k of keys) {
      const item = ITENS_LOJA[k];
      if (item) {
        texto += `  🐾 ${item.nome} — *${formatMoney(item.preco)}*\n`;
        texto += `    └ Comprar: \`${P}buy ${item.nome.replace(/^[^\p{L}\p{N}]+/u, '')}\`\n`;
      }
    }
  }
  texto +=
    `━━━━━━━━━━━━━━━━\n` +
    `*COMANDOS:*\n` +
    `  ${P}buy <item>      — Comprar item\n` +
    `  ${P}inventario      — Ver seus itens\n` +
    `  ${P}vender <item>   — Vender item`;

  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

// !lojafamilia
async function handleLojaFamilia(sock, msg, jid, getPrefix, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface === 'interativo') {
    return handleLojaCategoria(sock, msg, jid, 'family', 1, getPrefix, interfaceOptions);
  }
  const formatMoney = await getMoneyFormatter(msg);
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const categorias = {
    '🍼 ALIMENTOS': ['papinha', 'leiteinfantil', 'frutas', 'sopa', 'refeicao'],
    '🧸 BRINQUEDOS': ['blocos', 'bolainfantil', 'boneca', 'peluciafamilia', 'livroinfantil'],
  };

  let texto = '👨‍👩‍👧‍👦 ═══ LOJA DA FAMÍLIA ═══ 👨‍👩‍👧‍👦\n*ITENS DISPONÍVEIS:*\n';
  for (const [categoria, chaves] of Object.entries(categorias)) {
    texto += '\n' + categoria + '\n';
    for (const chave of chaves) {
      const item = ITENS_LOJA[chave];
      if (!item) continue;
      texto += '  • ' + item.nome + ' — *' + formatMoney(item.preco) + '*\n';
      texto += '    └ Comprar: *' + P + 'buy ' + chave + '*\n';
    }
  }
  texto += '\n📦 Consulte o estoque com *' + P + 'inventario*.';
  return sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

// !lojatec
async function handleLojaTec(sock, msg, jid, getPrefix, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface === 'interativo') return handleLojaCategoria(sock, msg, jid, 'tech', 1, getPrefix, interfaceOptions);
  const formatMoney = await getMoneyFormatter(msg);
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const currencyInfo = await moedaDaConta(msg);
  const categorias = {
    '🖥️ COMPUTADORES': ['notebook', 'pcgamerlegendario'],
    '📱 SMARTPHONES':  ['celular', 'smartphonebasico'],
    '🎮 PERIFÉRICOS':  ['mousegamer', 'monitor24'],
    '🎧 ÁUDIO':        ['fonesemfio'],
    '💾 ARMAZENAMENTO':['ssd1tb'],
  };

  let texto = `💻 ═══ LOJA DE TECNOLOGIA ═══ 💻\n*ITENS DISPONÍVEIS:*\n`;
  for (const [cat, keys] of Object.entries(categorias)) {
    texto += `\n${cat}\n`;
    for (const k of keys) {
      const item = ITENS_LOJA[k];
      if (item) {
        texto += `  💻 ${item.nome} — *${formatMoney(item.preco)}*\n`;
        texto += `    └ Comprar: \`${P}buy ${item.nome.replace(/^[^\p{L}\p{N}]+/u, '')}\`\n`;
      }
    }
  }
  texto +=
    `━━━━━━━━━━━━━━━━\n` +
    `*COMANDOS:*\n` +
    `  ${P}buy <item>      — Comprar item\n` +
    `  ${P}inventario      — Ver seus itens\n` +
    `  ${P}vender <item>   — Vender item`;

  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

// !lojacasal
async function handleLojaCasal(sock, msg, jid, getPrefix, interfaceOptions = {}) {
  if (interfaceOptions?.modoInterface === 'interativo') return handleLojaCategoria(sock, msg, jid, 'couple', 1, getPrefix, interfaceOptions);
  const formatMoney = await getMoneyFormatter(msg);
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const currencyInfo = await moedaDaConta(msg);
  const categorias = CATEGORIAS_LOJA_CASAL;

  let texto = `💕 ═══ LOJA DE CASAL ═══ 💕\n*ITENS DISPONÍVEIS:*\n`;
  for (const [cat, keys] of Object.entries(categorias)) {
    texto += `\n${cat}\n`;
    for (const k of keys) {
      const item = ITENS_LOJA[k];
      if (item) {
        texto += `  💕 ${item.nome} — *${formatMoney(item.preco)}*\n`;
        texto += `    └ Comprar: \`${P}buy ${item.nome.replace(/^[^\p{L}\p{N}]+/u, '')}\`\n`;
      }
    }
  }
  texto +=
    `━━━━━━━━━━━━━━━━\n` +
    `*COMANDOS:*\n` +
    `  ${P}buy <item>      — Comprar item\n` +
    `  ${P}inventario      — Ver seus itens\n` +
    `  ${P}vender <item>   — Vender item\n\n` +
    `💑 _Mostre seu amor com presentes incríveis!_`;

  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

// !buy
async function handleComprar(sock, msg, jid, caption) {
  const userId  = normalizarJidUsuario(resolveUserFromMsg(msg));
  const idGrupo = jid;
  const match   = caption.match(/buy\s+(.+)/i);

  if (!match) {
    await sock.sendMessage(jid, { text: '⚠️ Use: *!buy <nome do item>*\nExemplo: *!buy pizza*' }, { quoted: msg });
    return;
  }

  const itemDigitado = match[1].trim();
  const currencyInfo = await moedaDaConta(msg);
  const itemNome = resolverItemKey(itemDigitado);

  const itemInfo = itemNome
    ? (ITENS_LOJA[itemNome] || VARAS_PESCA?.[itemNome] || ISCAS?.[itemNome])
    : null;

  if (!itemInfo) {
    const formatMoney = await getMoneyFormatter(msg);
    const lista = Object.entries(ITENS_LOJA)
      .slice(0, 15)
      .map(([, v]) => `  • ${v.nome} (${formatMoney(v.preco)})`)
      .join('\n');
    await sock.sendMessage(jid, {
      text:
        `⚠️ *ITEM NÃO ENCONTRADO*\n\nO item *${itemDigitado}* não existe!\n\n` +
        `━━━━━━━━━━━━━━━━\n*ITENS DISPONÍVEIS:*\n${lista}\n\n` +
        `*USE:*\n  !buy <nome do item>\n  Exemplo: !buy Pizza Margherita`,
    }, { quoted: msg });
    return;
  }

  const walletBalance = await getWalletBalance(userId);
  if (walletBalance.linked) {
    await sock.sendMessage(jid, {
      text: 'A compra de itens com efeitos no inventário está temporariamente indisponível para contas vinculadas.',
    }, { quoted: msg });
    return;
  }

  const preco = itemInfo.preco;
  const tributacao = await republicaEconomia.calcularImpostoConsumo(idGrupo, preco);
  const impostoConsumo = tributacao.imposto;
  const totalCompra = preco + impostoConsumo;
  const ehPesca = !!(VARAS_PESCA?.[itemNome] || ISCAS?.[itemNome]);
  const ehPet = itemPetLegado(itemInfo);
  if(ehPet&&!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('lojapet')},{quoted:msg});
  const ehFamilia = String(itemInfo.categoria || '').startsWith('familia');

  const resultado = await comprarComGold({
    idWhatsApp: userId,
    idGrupo,
    preco: totalCompra,
    descricaoGold: `Compra: ${itemInfo.nome}${impostoConsumo ? ` (CBS/IBS: ${impostoConsumo})` : ''}`,
    modeloInventario: (ehPesca || ehPet || ehFamilia) ? CarteiraGrupo : Usuario,
    filtroInventario: (ehPesca || ehPet || ehFamilia)
      ? { idWhatsApp: userId, idGrupo }
      : { idWhatsApp: userId },
    campoInventario: ehFamilia
      ? `itensFamilia.${itemNome}`
      : ehPet
        ? `itensPets.${itemNome}`
        : ehPesca
          ? `itensPesca.${itemNome}`
          : `inventory.${itemNome}`,
  });

  if (!resultado.ok) {
    if (resultado.motivo === 'GOLD_INSUFICIENTE') {
      const carteiraAtual = await getCarteira(userId, idGrupo);
      const saldoAtual    = carteiraAtual?.gold ?? 0;
      await sock.sendMessage(jid, {
        text:
          `⚠️ *SALDO INSUFICIENTE*\n\nVocê não tem *${formatWalletAmount(preco, walletBalance)}* neste grupo!\n\n` +
          `━━━━━━━━━━━━━━━━\n*SEU SALDO:*\n` +
          `  💰 Disponível: *${formatWalletAmount(saldoAtual, carteiraAtual)}*\n` +
          `  💎 Precisa de: *${formatWalletAmount(preco, carteiraAtual)}*`,
      }, { quoted: msg });
      return;
    }
    await sock.sendMessage(jid, {
      text: resultado.motivo === 'ESTORNO_FALHOU'
        ? '🚨 A compra encontrou uma falha e não foi possível confirmar o estorno. Não tente comprar novamente agora; procure um administrador para verificar seu saldo e inventário.'
        : '⚠️ Erro ao processar a compra. O débito foi estornado. Tente novamente.',
    }, { quoted: msg });
    return;
  }

  if (impostoConsumo > 0) {
    try {
      await republicaEconomia.registarImpostoConsumo(idGrupo, impostoConsumo, `Compra na loja: ${itemInfo.nome}`, userId);
    } catch (erroTesouro) {
      await alterarGold(userId, idGrupo, impostoConsumo, 'Estorno: imposto de consumo não contabilizado').catch(() => {});
      console.error('[Republica] Falha ao registar imposto da loja; imposto devolvido:', erroTesouro.message);
    }
  }
  const saldoFinal = resultado.carteira?.gold ?? 0;

  await sock.sendMessage(jid, {
    text:
      `┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓\n` +
      `┋✦ 🛒 COMPRA REALIZADA! ✦\n` +
      `┋✧ Você comprou com sucesso! ✧\n` +
      `┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛\n┋\n` +
      `┋✧ DETALHES: ✧\n` +
      `┋  📦 Item: *${itemInfo.nome}*\n` +
      `┋  💵 Preço: *${formatWalletAmount(preco, walletBalance)}*\n` +
      (impostoConsumo > 0 ? `┋  🧾 CBS/IBS: *${formatWalletAmount(impostoConsumo, walletBalance)}*\n` : '') +
      `┋  💳 Total: *${formatWalletAmount(totalCompra, walletBalance)}*\n` +
      `┋\n┋━━━━━━━━━━━━━━━━\n┋*SALDO ATUALIZADO:*\n` +
      `┋  ✅ Novo saldo: *${formatWalletAmount(saldoFinal, resultado.carteira)}*`,
  }, { quoted: msg });
}

// !vender
async function handleVender(sock, msg, jid, caption) {
  const userId = normalizarJidUsuario(resolveUserFromMsg(msg));
  const wallet = await getWalletBalance(userId);
  if (wallet.linked) {
    await sock.sendMessage(jid, {
      text: 'A venda direta de itens está temporariamente indisponível para contas vinculadas; seu saldo permanece seguro.',
    }, { quoted: msg });
    return;
  }
  const partesVenda = extrairArgumentosComando(caption, 'vender').split(/\s+/).filter(Boolean);
  const quantidadeRaw = partesVenda.pop();
  const precoRaw = partesVenda.pop();
  const itemDigitado = partesVenda.join(' ').trim();
  const precoDigitado = /^\d+$/.test(precoRaw || '') ? Number(precoRaw) : NaN;
  const quantidade = /^\d+$/.test(quantidadeRaw || '') ? Number(quantidadeRaw) : NaN;
  const itemKey = itemDigitado ? resolverItemKey(itemDigitado) : null;
  const itemInfo = itemKey ? ITENS_LOJA[itemKey] : null;

  if (!itemInfo) {
    await sock.sendMessage(jid, {
      text: `⚠️ Item *${itemDigitado || '(não informado)'}* não existe! Use *!loja* para ver os itens.\nExemplo: *!vender Pizza Margherita 50 3*`,
    }, { quoted: msg });
    return;
  }
  if (!Number.isSafeInteger(precoDigitado) || !Number.isSafeInteger(quantidade)) {
    await sock.sendMessage(jid, {
      text: '⚠️ Use: *!vender <item> <preço> <quantidade>*\nExemplo: *!vender Pizza Margherita 50 3*',
    }, { quoted: msg });
    return;
  }
  if (precoDigitado <= 0 || quantidade <= 0) {
    await sock.sendMessage(jid, { text: '⚠️ Preço e quantidade devem ser maiores que 0!' }, { quoted: msg });
    return;
  }

  // ⚠️ SEGURANÇA: o preço de venda nunca pode ultrapassar o preço oficial
  // do item (itemInfo.preco). Sem esta trava, qualquer pessoa poderia
  // digitar um preço absurdo (ex: !vender pizza 999999999 1) e mintar
  // gold do nada, quebrando toda a economia do bot.
  const preco = Math.min(precoDigitado, itemInfo.preco);

  const ehPet = itemPetLegado(itemInfo);
  if(ehPet&&!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('lojapet')},{quoted:msg});
  const ehFamilia = String(itemInfo.categoria || '').startsWith('familia');
  const inventarioAtual = (ehPet || ehFamilia)
    ? await CarteiraGrupo.findOne({ idWhatsApp: userId, idGrupo: jid })
      .select(ehFamilia ? 'itensFamilia' : 'itensPets').lean()
    : await Usuario.findOne({ idWhatsApp: userId }).select('inventory').lean();
  const campoGrupo = ehFamilia ? 'itensFamilia' : 'itensPets';
  const mapaGrupo = inventarioAtual?.[campoGrupo];
  const qtdDisponivel = (ehPet || ehFamilia)
    ? (mapaGrupo instanceof Map
      ? (mapaGrupo.get(itemKey) ?? 0)
      : (mapaGrupo?.[itemKey] ?? 0))
    : (inventarioAtual?.inventory?.[itemKey] ?? 0);

  if (qtdDisponivel < quantidade) {
    await sock.sendMessage(jid, {
      text:
        `⚠️ *ESTOQUE INSUFICIENTE*\n\n` +
        `📦 Você tem: *${qtdDisponivel}x ${itemInfo.nome}*\n` +
        `📊 Precisa de: *${quantidade}x*`,
    }, { quoted: msg });
    return;
  }

  const totalRecebido = preco * quantidade;
  const resultado = await venderComGold({
    idWhatsApp: userId,
    idGrupo: jid,
    valorTotal: totalRecebido,
    descricaoGold: `Venda: ${itemInfo.nome} x${quantidade}`,
    modeloInventario: (ehPet || ehFamilia) ? CarteiraGrupo : Usuario,
    filtroInventario: (ehPet || ehFamilia) ? { idWhatsApp: userId, idGrupo: jid } : { idWhatsApp: userId },
    campoInventario: ehFamilia
      ? `itensFamilia.${itemKey}`
      : ehPet
        ? `itensPets.${itemKey}`
        : `inventory.${itemKey}`,
    quantidade,
  });
  if (!resultado.ok) {
    if (resultado.motivo === 'ITEM_INSUFICIENTE') {
      await sock.sendMessage(jid, {
        text: `⚠️ Estoque de *${itemInfo.nome}* mudou antes da venda ser concluída. Tente novamente.`,
      }, { quoted: msg });
      return;
    }
    await sock.sendMessage(jid, {
      text: resultado.motivo === 'ESTORNO_FALHOU'
        ? '🚨 A venda falhou e não consegui confirmar a devolução do item ao inventário. Não tente repetir a operação; procure um administrador para conferir seus dados.'
        : '⚠️ Não foi possível concluir a venda. Seu item foi devolvido ao inventário.',
    }, { quoted: msg });
    return;
  }

  const carteira = resultado.carteira;

  const avisoPrecoAjustado = preco < precoDigitado
    ? `\n_(preço ajustado para o máximo permitido.)_`
    : '';

  await sock.sendMessage(jid, {
    text:
      `✅ *VENDA REALIZADA!* ✅\n\n` +
      `📦 Item: *${itemInfo.nome}*\n` +
      `💵 Preço unitário: *${formatWalletAmount(preco, carteira)}*${avisoPrecoAjustado}\n` +
      `📊 Quantidade: *${quantidade}*\n` +
      `💰 Total recebido: *${formatWalletAmount(totalRecebido, carteira)}*\n\n` +
      `━━━━━━━━━━━━━━━━\n` +
      `💎 Novo saldo: *${formatWalletAmount(carteira?.gold ?? 0, carteira)}*`,
  }, { quoted: msg });
}

// !inventario
const MSG_INVENTARIO_VAZIO =
  `📦 *SEU INVENTÁRIO* 📦\n\n` +
  `Você não possui itens no momento!\n\n` +
  `*COMO GANHAR ITENS?*\n` +
  `  🛒 Comprar na loja: *!loja*\n` +
  `  📋 Completar missões: *!missao*\n\n` +
  `Use *!buy <item>* para começar!`;

async function handleInventario(sock, msg, jid) {
  const userId = normalizarJidUsuario(resolveUserFromMsg(msg));
  const [user, carteira] = await Promise.all([
    Usuario.findOne({ idWhatsApp: userId }).select('inventory').lean(),
    getCarteira(userId, jid),
  ]);

  const globalItems = Object.entries(user?.inventory ?? {})
    .filter(([key, qtd]) => qtd > 0 && ITENS_LOJA[key]&&(petsLegadoAtivo()||!itemPetLegado(ITENS_LOJA[key])));
  const itensPetRaw = carteira?.itensPets instanceof Map
    ? Object.fromEntries(carteira.itensPets.entries())
    : (carteira?.itensPets || {});
  const itensFamiliaRaw = carteira?.itensFamilia instanceof Map
    ? Object.fromEntries(carteira.itensFamilia.entries())
    : (carteira?.itensFamilia || {});
  const groupPetItems = Object.entries(petsLegadoAtivo()?itensPetRaw:{})
    .filter(([key, qtd]) => qtd > 0 && ITENS_LOJA[key]);
  const groupFamilyItems = Object.entries(itensFamiliaRaw)
    .filter(([key, qtd]) => qtd > 0 && ITENS_LOJA[key]);
  const itensValidos = [...globalItems, ...groupPetItems, ...groupFamilyItems];

  if (!itensValidos.length) {
    await sock.sendMessage(jid, { text: MSG_INVENTARIO_VAZIO }, { quoted: msg });
    return;
  }

  const totalItens = itensValidos.reduce((acc, [, qtd]) => acc + qtd, 0);
  const porCategoria = {};
  for (const [key, qtd] of itensValidos) {
    const info = ITENS_LOJA[key];
    const cat = info.categoria || 'outros';
    if (!porCategoria[cat]) porCategoria[cat] = [];
    porCategoria[cat].push(`  • ${info.nome} × ${qtd}`);
  }

  const emojiCat = {
    comida: '🍔', petcomida: '🦴', petbrinquedo: '🎾', petcuidado: '💊',
    petacessorio: '🎀', especial: '⭐', casal: '💕', tec: '💻',
    familiaalimento: '🍼', familiabrinquedo: '🧸',
    estilo: '👗', pet: '🐾', outros: '📦',
  };
  const linhas = Object.entries(porCategoria)
    .map(([cat, items]) => `${emojiCat[cat] ?? '📦'} *${cat.toUpperCase()}*\n${items.join('\n')}`)
    .join('\n\n');

  await sock.sendMessage(jid, {
    text:
      `📦 *SEU INVENTÁRIO* 📦\n\n${linhas}\n\n` +
      `━━━━━━━━━━━━━━━━\n*TOTAL:* ${totalItens} item(ns)\n` +
      `_Itens de pets e da família ficam vinculados ao inventário deste grupo._\n\n` +
      `💰 *SALDO ${carteira?.walletLinked ? 'DA CONTA' : 'NESTE GRUPO'}:* *${formatWalletAmount(carteira?.gold ?? 0, carteira)}*`,
  }, { quoted: msg });
}

module.exports = {
  CATEGORIAS_LOJA_INTERATIVA,
  CATEGORIAS_LOJA_CASAL,
  handleGold,
  handleLoja,
  handleLojaFood,
  handleLojaPet,
  handleLojaFamilia,
  handleLojaTec,
  handleLojaCasal,
  handleLojaCategoria,
  handleSelecionarItemLoja,
  handleConfirmarCompraInterativa,
  handleCancelarCompraInterativa,
  handleComprar,
  handleVender,
  handleInventario,
};
