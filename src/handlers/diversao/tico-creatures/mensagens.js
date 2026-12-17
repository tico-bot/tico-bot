'use strict';

// A apresentação de Tico Creatures reutiliza a identidade visual do Tico.
// A formatação base pertence ao Tico Messages; este módulo define apenas
// os cartões e a linguagem específicos do RPG.

const {
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
  jaEstaFormatada,
} = require('../../../utils/mensagens');

const TITULOS_POR_CONTEXTO = [
  { padrao: /^(?:⚠️|❌|🚫)/u, titulo: '⚠️ ATENÇÃO' },
  { padrao: /^(?:⏳|⌛)/u, titulo: '⏳ AGUARDE UM POUCO' },
  { padrao: /^🔎/u, titulo: '🔎 BUSCA NO BESTIÁRIO' },
  { padrao: /^(?:📖|📚)/u, titulo: '📖 FICHA DA CRIATURA' },
  { padrao: /^(?:⚔️|🛡️)/u, titulo: '⚔️ COMBATE' },
  { padrao: /^(?:🏋️|💪)/u, titulo: '🏋️ TREINAMENTO' },
  { padrao: /^(?:🎯|🧭)/u, titulo: '🎯 EXPLORAÇÃO' },
  { padrao: /^(?:✅|🎉|🏆|🌟)/u, titulo: '✅ AÇÃO CONCLUÍDA' },
];

const TITULO_EXPLICITO = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?\*[^*]{3,90}\*(?:\s*(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|\(\d+\)))*\s*$/u;

function linhasDaMensagem(linhas) {
  const origem = Array.isArray(linhas) ? linhas : [linhas];
  return origem.flatMap(linha => String(linha ?? '').split(/\r?\n/u));
}

function formatarCartaoCriatura(titulo, linhas = [], opcoes = {}) {
  const nome = String(titulo ?? '').trim() || '🐾 TICO CREATURES';
  const corpo = linhasDaMensagem(linhas);
  const cartao = formatarCartaoTicoOrnamentado(nome, corpo, opcoes);
  return compactarCabecalhoCartaoTico(cartao);
}

function formatarMensagemCriatura(texto, opcoes = {}) {
  const conteudo = String(texto ?? '').trim();
  if (!conteudo || jaEstaFormatada(conteudo)) return conteudo;

  const linhas = conteudo.split(/\r?\n/u);
  const indiceTitulo = linhas.findIndex(linha => linha.trim());
  const primeiraLinha = indiceTitulo >= 0 ? linhas[indiceTitulo].trim() : '';
  let titulo = '🐾 TICO CREATURES';

  if (TITULO_EXPLICITO.test(primeiraLinha)) {
    titulo = primeiraLinha.replace(/\*/gu, '').replace(/\s+/gu, ' ').trim();
    linhas.splice(indiceTitulo, 1);
  } else {
    const contexto = TITULOS_POR_CONTEXTO.find(item => item.padrao.test(primeiraLinha));
    if (contexto) titulo = contexto.titulo;
  }

  while (linhas.length && !linhas[0].trim()) linhas.shift();
  while (linhas.length && !linhas[linhas.length - 1].trim()) linhas.pop();

  return formatarCartaoCriatura(titulo, linhas, opcoes);
}

function formatarFeedbackCriatura(texto, tipo = 'info') {
  const tipos = {
    sucesso: '✅ AÇÃO CONCLUÍDA',
    erro: '⚠️ ATENÇÃO',
    aviso: '⚠️ AVISO',
    info: '✦ TICO CREATURES',
  };
  const titulo = tipos[tipo] || tipos.info;
  return formatarCartaoCriatura(titulo, [String(texto ?? '').trim()]);
}

function textoSeguro(valor, limite = 100) {
  return String(valor ?? '')
    .replace(/[\r\n\u0000-\u001F\u007F]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/[*_~]/gu, '')
    .trim()
    .slice(0, limite);
}

function campoFicha(rotulo, valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  return '• *' + rotulo + ':* ' + textoSeguro(valor, 80);
}

function formatarFichaCriatura(dados = {}) {
  const nome = textoSeguro(dados.nome || dados.nickname || 'Criatura sem apelido', 40);
  const especie = textoSeguro(dados.especie || dados.speciesName || '', 60);
  const linhas = ['🐾 *' + nome + '*'];

  if (especie && especie !== nome) linhas.push('• *Espécie:* ' + especie);

  const campos = [
    ['Afinidade', dados.afinidade ?? dados.affinity],
    ['Raridade', dados.raridade ?? dados.rarity],
    ['Nível', dados.nivel ?? dados.level],
    ['Experiência', dados.xp === undefined ? undefined : String(dados.xp) + ' XP'],
    ['Vigor', dados.vigor],
    ['Ataque', dados.ataque ?? dados.attack],
    ['Defesa', dados.defesa ?? dados.defense],
    ['Agilidade', dados.agilidade ?? dados.agility],
    ['Vínculo', dados.vinculo ?? dados.bond],
    ['Habilidade-assinatura', dados.habilidade],
    ['Habitat', dados.habitat],
  ];

  for (const [rotulo, valor] of campos) {
    const linha = campoFicha(rotulo, valor);
    if (linha) linhas.push(linha);
  }

  return formatarCartaoCriatura('📖 FICHA DA CRIATURA', linhas);
}

module.exports = {
  formatarCartaoCriatura,
  formatarMensagemCriatura,
  formatarFeedbackCriatura,
  formatarFichaCriatura,
  textoSeguro,
};
