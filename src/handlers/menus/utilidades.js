'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');

async function handleMenuUtil(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '╔══════════════════════╗',
    '      🔧 MENU UTILIDADES',
    '╚══════════════════════╝',
    '',
    '🤖 *PING DO TICO*',
    '  ▸ ' + P + 'ping — velocidade, atraso, memória, grupos e comandos',
    '',
    '📍 *CONSULTAS*',
    '  ▸ ' + P + 'cep <CEP> — consultar CEP',
    '  ▸ ' + P + 'clima <cidade> — condições do tempo',
    '  ▸ ' + P + 'calcular <expressão> — calculadora',
    '  ▸ ' + P + 'moeda <valor> <origem> <destino> — conversão de moeda',
    '  ▸ ' + P + 'moedas — cotações do dólar, euro e criptomoedas',
    '',
    '🌐 *TEXTO & IDIOMAS*',
    '  ▸ ' + P + 'tts <texto> — transformar texto em áudio de voz',
    '  ▸ Responda a uma mensagem de texto com ' + P + 'tts para narrá-la',
    '  ▸ ' + P + 'traduzir <idioma> <texto> — traduzir texto',
    '  ▸ ' + P + 'inverter <texto> — inverter o texto',
    '  ▸ ' + P + 'gerarnome — gerar um nickname',
    '  ▸ ' + P + 'gimage <termo> — pesquisar imagens no Google Imagens',
    '  ▸ ' + P + 'pinterest <termo> — pesquisar imagens no Pinterest',
    '  ▸ ' + P + 'fofoca',
    '',
    '📡 *CÓDIGO MORSE*',
    '  ▸ ' + P + 'morse <texto> — codificar em Morse',
    '  ▸ ' + P + 'codigomorse <texto> — alias de morse',
    '  ▸ ' + P + 'demorse <código> — decodificar Morse',
    '  ▸ ' + P + 'decodificarmorse <código> — alias de demorse',
    '',
    '👤 *PERFIL & PROGRESSO*',
    '  ▸ ' + P + 'perfil — ver seu perfil',
    '  ▸ ' + P + 'msg — consultar suas mensagens neste grupo',
    '  ▸ ' + P + 'bio <texto> — definir sua bio',
    '  ▸ ' + P + 'level — consultar nível e XP',
    '  ▸ ' + P + 'level on — ativar XP e níveis (admins)',
    '  ▸ ' + P + 'level off — desativar XP e níveis (admins)',
    '  ▸ ' + P + 'ranklevel — ranking de níveis',
    '  ▸ ' + P + 'meupainel / ' + P + 'site — acessar o painel',
    '  ▸ ' + P + 'recuperar — gerar código de verificação (use em conversa privada)',
    '  ▸ ' + P + 'resetsenha — instruções para redefinir a senha no painel',
    '',
    '🔗 *OUTROS*',
    '  ▸ ' + P + 'encurtar <link> — encurtar link',
    '  ▸ ' + P + 'qrcode <texto/link> — gerar QR code',
    '  ▸ ' + P + 'piada — piada aleatória',
    '  ▸ ' + P + 'fato — curiosidade aleatória',
    '  ▸ ' + P + 'alteradores — efeitos de áudio e vídeo',
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━'
  ].join('\n');
  await enviarMenuComandos(sock, msg, jid, menu);
}

async function handleMenuBaixar(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '╔══════════════════════╗',
    '        📥 MENU DOWNLOADS',
    '╚══════════════════════╝',
    '',
    '🎧 *MÚSICA & ÁUDIO*',
    '  ▸ ' + P + 'som <música/artista> — pesquisar no YouTube e receber a faixa em MP3',
    '  ▸ ' + P + 'play <música/artista> — atalho de som',
    '  ▸ ' + P + 'audio <link> — extrair o áudio de um vídeo por link',
    '  ▸ Responda a um vídeo ou figurinha sonora com ' + P + 'audio para extrair o som',
    '  ▸ ' + P + 'cortaraudio <segundos> — responda a um áudio para manter os primeiros segundos (ex.: 30)',
    '  ▸ ' + P + 'playmp4 — receber o vídeo da última música pesquisada',
    '  ▸ ' + P + 'playdoc — receber a última música como documento MP3',
    '  ▸ ' + P + 'letramúsica <música/artista> — consultar uma prévia da letra',
    '  ▸ ' + P + 'letramusica / ' + P + 'letramsc — atalhos de letramúsica',
    '  ▸ playmp4 e playdoc ficam disponíveis por até 10 minutos após a pesquisa',
    '',
    '📱 *VÍDEOS & REDES SOCIAIS*',
    '  ▸ ' + P + 'tiktok <link> — baixar vídeo ou publicação de fotos do TikTok',
    '  ▸ ' + P + 'save <link> — baixar mídia de plataformas compatíveis',
    '  ▸ ' + P + 'saverec <link> — recortar os primeiros 10 segundos de um vídeo e criar uma figurinha',
    '  ▸ ' + P + 'pinterest <termo> — pesquisar e receber até 5 imagens',
    '  ▸ ' + P + 'pinterest <link> — baixar imagem ou vídeo de um Pin',
    '  ▸ ' + P + 'pinterest2 <link> — atalho para baixar um Pin',
    '',
    '🔎 *COMO USAR*',
    '  ▸ Envie o link completo junto ao comando',
    '  ▸ Use um link público e acessível; conteúdos privados ou protegidos podem exigir autenticação',
    '  ▸ O Tico confirma o resultado e envia a mídia quando o download termina',
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━'
  ].join('\n');
  await enviarMenuComandos(sock, msg, jid, menu);
}

module.exports = { handleMenuUtil, handleMenuBaixar };
