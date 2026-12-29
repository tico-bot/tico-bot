'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { obterEspeciePorId } = require('../../../config/tico-creatures/catalogo');
const {obterForma}=require('../../../config/tico-creatures/desenvolvimento');
const { logError } = require('../../../utils/logging');
const { formatarNumeroBR } = require('../../../utils/numberFormat');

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
  const nome = String(titulo ?? '').trim() || '🐾 TICO CRIATURAS';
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
  let titulo = '🐾 TICO CRIATURAS';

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
  if(process.env.TICO_CREATURES_METRICS_ENABLED==='true')require('../../../utils/games/tico-creatures/telemetria').telemetry.feedback(tipo);
  const tipos = {
    sucesso: '✅ AÇÃO CONCLUÍDA',
    erro: '⚠️ ATENÇÃO',
    aviso: '⚠️ AVISO',
    info: '✦ TICO CRIATURAS',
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
  if (dados.companheiro) linhas.push('✦ Companheiro principal');
  if (especie && especie !== nome) linhas.push('• *Espécie:* ' + especie);
  const adicionar = (rotulo, valor) => { const linha = campoFicha(rotulo, valor); if (linha) linhas.push(linha); };
  adicionar('Afinidade', dados.afinidade ?? dados.affinity);
  adicionar('Raridade', dados.raridade ?? dados.rarity);
  adicionar('Forma',dados.forma);
  adicionar('Temperamento',dados.temperamento);
  if (dados.nivel !== undefined || dados.level !== undefined) {
    linhas.push('', '*DESENVOLVIMENTO*');
    adicionar('Nível', dados.nivel ?? dados.level);
    adicionar('Experiência', dados.xp === undefined ? undefined : formatarNumeroBR(dados.xp) + ' XP');
    if (Number.isFinite(dados.progresso)) {
      const pct = Math.max(0, Math.min(100, dados.progresso));
      const preenchidos = Math.floor(pct / 10);
      linhas.push('• ' + '█'.repeat(preenchidos) + '░'.repeat(10 - preenchidos) + ' ' + pct + '%');
    }
    adicionar('Próximo nível', dados.xpRestante === undefined ? undefined : (dados.xpRestante === 0 ? 'Nível máximo' : formatarNumeroBR(dados.xpRestante) + ' XP restantes'));
    adicionar('Foco de treino',dados.foco);
    adicionar('Vínculo', dados.vinculo === undefined && dados.bond === undefined ? undefined : (dados.vinculo ?? dados.bond) + '%');
  }
  linhas.push('', '*ATRIBUTOS*');
  adicionar('Vigor', dados.vigor);
  adicionar('Ataque', dados.ataque ?? dados.attack);
  adicionar('Defesa', dados.defesa ?? dados.defense);
  adicionar('Agilidade', dados.agilidade ?? dados.agility);
  linhas.push('', '*ESPÉCIE & HABITAT*');
  adicionar('Habilidade-assinatura', dados.habilidade);
  adicionar('Habitat', dados.habitat);
  if (dados.comportamento) linhas.push('• ' + textoSeguro(dados.comportamento, 160));
  if (dados.papel) linhas.push('• ' + textoSeguro(dados.papel, 130));
  return formatarCartaoCriatura(dados.titulo || '📖 FICHA DA CRIATURA', linhas);
}

// Um ponto de entrega para fichas ilustradas, sempre com fallback textual.
// O caminho é exclusivamente uma chave validada do catálogo estático.
async function enviarFichaComArte(sock, jid, msg, especieId, ficha, { readFile = fs.readFile, formId = null } = {}) {
  const especie = obterEspeciePorId(especieId);
  try {
    if (especie?.assetKey === especie.speciesId + '.png') {
      const asset=obterForma(especieId,formId)?.assetKey||especie.assetKey;
      const image = await readFile(path.resolve(__dirname, '../../../../image/Creatures', asset));
      if (Buffer.isBuffer(image) && image.length > 0 && image.length <= 512 * 1024) {
        return await sock.sendMessage(jid, { image, caption: ficha }, { quoted: msg });
      }
    }
  } catch (error) {
    logError('TicoCriaturas.ficha', error, 'Falha da arte; enviando ficha textual');
  }
  return sock.sendMessage(jid, { text: ficha }, { quoted: msg });
}

function mensagemReservaPropriedade(error){
  if(error?.code==='CREATURE_RESERVED')return 'A criatura está reservada para uma oferta de comércio ou mudou de proprietário. Consulte !meusanuncioscriatura.';
  if(error?.code==='TRANSACTION_UNAVAILABLE')return 'Esta ação está temporariamente indisponível. Nenhuma mudança foi confirmada.';
  return null;
}

module.exports = {
  mensagemReservaPropriedade,
  formatarCartaoCriatura,
  formatarMensagemCriatura,
  formatarFeedbackCriatura,
  formatarFichaCriatura,
  enviarFichaComArte,
  textoSeguro,
};
