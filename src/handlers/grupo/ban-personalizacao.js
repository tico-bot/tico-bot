'use strict';

const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const GrupoConfig = require('../../models/GrupoConfig');
const { checkAdmin, somenteGrupo } = require('./helpers');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');
const { getGroupPrefix } = require('../../utils/config/prefixos');

const LIMITE_MSG_BAN = 5000;
const LIMITE_MIDIA_BAN = 8 * 1024 * 1024;

function prefixoDoGrupo(jid, caption, comando) {
  const prefixoPersonalizado = getGroupPrefix(jid);
  return prefixoPersonalizado && prefixoPersonalizado !== '!'
    ? prefixoPersonalizado
    : prefixoDoComando(caption, comando);
}

function escaparExpressao(valor) {
  return String(valor || '').replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function extrairArgumentos(caption, comando) {
  const texto = String(caption || '');
  const prefixo = prefixoDoComando(texto, comando);
  const inicio = new RegExp('^' + escaparExpressao(prefixo) + escaparExpressao(comando) + '(?:\\s+|$)', 'iu');
  return texto.replace(inicio, '').trim();
}

function desembrulharMensagem(valor) {
  return valor?.ephemeralMessage?.message ||
    valor?.viewOnceMessage?.message ||
    valor?.viewOnceMessageV2?.message ||
    valor?.documentWithCaptionMessage?.message ||
    valor ||
    {};
}

function obterContextoCitacao(conteudo) {
  return conteudo?.extendedTextMessage?.contextInfo ||
    conteudo?.imageMessage?.contextInfo ||
    conteudo?.videoMessage?.contextInfo ||
    conteudo?.documentMessage?.contextInfo ||
    null;
}

function identificarMidia(midia, tipo) {
  if (!midia || !['image', 'video'].includes(tipo)) return null;
  const mimetype = String(midia.mimetype || '').trim().toLowerCase();
  const gif = tipo === 'video' &&
    (midia.gifPlayback === true || mimetype === 'image/gif');

  if (tipo === 'image' && mimetype.startsWith('image/')) {
    return { tipo: 'image', mimetype: mimetype || 'image/jpeg', gif: false };
  }
  if (tipo === 'video' && (mimetype.startsWith('video/') || gif)) {
    return { tipo: 'video', mimetype: mimetype || 'video/mp4', gif };
  }
  return null;
}

function substituirMarcadoresBan(template, dados = {}) {
  const numero = String(dados.numero || '').replace(/\D/g, '');
  const mencao = numero ? '@' + numero : 'participante';
  const nome = String(dados.nome || mencao);
  const grupo = String(dados.nomeGrupo || 'este grupo');
  const descricao = String(dados.descricao || 'Descrição não definida.');

  return String(template || '')
    .replace(/#numerodele#/giu, mencao)
    .replace(/\{nome\}/giu, nome)
    .replace(/#nomedogp#/giu, grupo)
    .replace(/#descri(?:ç|c)(?:ã|a)o#/giu, descricao);
}

async function obterConfigBan(idGrupo) {
  return GrupoConfig.findOne({ idGrupo })
    .select('+banMidia')
    .lean();
}

async function handleLegendaBan(sock, msg, content, jid, caption) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'legendaban')) return;

  const mensagem = extrairArgumentos(caption, 'legendaban');
  if (!mensagem) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'legendaban',
      prefixo: prefixoDoGrupo(jid, caption, 'legendaban'),
      titulo: 'PERSONALIZAR A MENSAGEM DO BAN',
      descricao: 'Defina o texto que acompanhará o banimento individual neste grupo.',
      formato: '<sua mensagem>',
      exemplos: ['{nome} foi removido do grupo!', '#numerodele# foi banido de #nomedogp#!'],
      observacoes: [
        'Marcadores: {nome} mostra o nome do participante; #numerodele# menciona a pessoa; #nomedogp# mostra o grupo; #descrição# insere a descrição.',
        'Use ' + prefixoDoGrupo(jid, caption, 'legendaban') + 'legendaban padrao para restaurar somente o texto original.',
        'O limite é de ' + LIMITE_MSG_BAN + ' caracteres.',
      ],
      relacionados: [
        prefixoDoGrupo(jid, caption, 'legendaban') + 'fundoban',
        prefixoDoGrupo(jid, caption, 'legendaban') + 'banconfig',
        prefixoDoGrupo(jid, caption, 'legendaban') + 'banpadrao',
      ],
    });
    return;
  }

  if (mensagem.toLowerCase() === 'padrao' || mensagem.toLowerCase() === 'padrão') {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $unset: { banMensagem: 1 } },
      { upsert: true },
    );
    await sock.sendMessage(jid, {
      text: '✅ A mensagem personalizada do /ban foi removida. O Tico voltou ao texto original.',
    }, { quoted: msg });
    return;
  }

  if (mensagem.length > LIMITE_MSG_BAN) {
    await sock.sendMessage(jid, {
      text: '⚠️ A mensagem pode ter no máximo ' + LIMITE_MSG_BAN + ' caracteres.',
    }, { quoted: msg });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { banMensagem: mensagem } },
    { upsert: true },
  );

  await sock.sendMessage(jid, {
    text: '✅ Mensagem personalizada do /ban salva!\n\nPrévia:\n' + mensagem,
  }, { quoted: msg });
}

async function handleFundoBan(sock, msg, content, jid, caption) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'fundoban')) return;

  const atual = desembrulharMensagem(content);
  const original = desembrulharMensagem(msg?.message);
  const contexto = obterContextoCitacao(atual) || obterContextoCitacao(original);
  const citado = desembrulharMensagem(contexto?.quotedMessage);
  const candidatos = [atual, original, citado];
  let midia = null;
  let tipo = null;

  for (const candidato of candidatos) {
    if (candidato?.imageMessage) {
      midia = candidato.imageMessage;
      tipo = 'image';
      break;
    }
    if (candidato?.videoMessage) {
      midia = candidato.videoMessage;
      tipo = 'video';
      break;
    }
  }

  const tipoValidado = identificarMidia(midia, tipo);
  if (!midia || !tipoValidado) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'fundoban',
      prefixo: prefixoDoGrupo(jid, caption, 'fundoban'),
      titulo: 'PERSONALIZAR A MÍDIA DO BAN',
      descricao: 'Envie uma imagem, vídeo ou GIF e responda à mídia com este comando. Também pode escrever o comando na legenda da própria mídia.',
      formato: '(responder à imagem, vídeo ou GIF)',
      exemplos: ['envie a mídia e responda com ' + prefixoDoGrupo(jid, caption, 'fundoban') + 'fundoban'],
      observacoes: [
        'A mídia personalizada substitui o vídeo e a imagem originais do /ban.',
        'O áudio complementar atual será mantido.',
        'Limite de 8 MB por mídia.',
        'Use ' + prefixoDoGrupo(jid, caption, 'fundoban') + 'banpadrao para remover a personalização.',
      ],
      relacionados: [
        prefixoDoGrupo(jid, caption, 'fundoban') + 'legendaban <mensagem>',
        prefixoDoGrupo(jid, caption, 'fundoban') + 'banconfig',
      ],
    });
    return;
  }

  try {
    const stream = await downloadContentFromMessage(midia, tipoValidado.tipo);
    const partes = [];
    let tamanho = 0;
    for await (const parte of stream) {
      const chunk = Buffer.from(parte);
      tamanho += chunk.length;
      if (tamanho > LIMITE_MIDIA_BAN) {
        throw new Error('A mídia ultrapassa o limite de 8 MB.');
      }
      partes.push(chunk);
    }

    const buffer = Buffer.concat(partes);
    if (!buffer.length) throw new Error('A mídia recebida está vazia.');

    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      {
        $set: {
          banMidia: buffer.toString('base64'),
          banMidiaTipo: tipoValidado.tipo,
          banMidiaMime: tipoValidado.mimetype,
          banMidiaGif: tipoValidado.gif,
        },
      },
      { upsert: true },
    );

    const nomeTipo = tipoValidado.gif ? 'GIF' : tipoValidado.tipo === 'image' ? 'imagem' : 'vídeo';
    await sock.sendMessage(jid, {
      text: '✅ ' + nomeTipo.charAt(0).toUpperCase() + nomeTipo.slice(1) +
        ' personalizado salvo! Ele substituirá a mídia visual original do /ban.',
    }, { quoted: msg });
  } catch (erro) {
    console.error('[handleFundoBan] Erro:', erro.message);
    await sock.sendMessage(jid, {
      text: '❌ Não consegui salvar essa mídia: ' + erro.message,
    }, { quoted: msg });
  }
}

async function handleBanConfig(sock, msg, jid, caption = '') {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'banconfig')) return;

  const prefixo = prefixoDoGrupo(jid, caption, 'banconfig');
  const cfg = await obterConfigBan(jid);
  const mensagem = cfg?.banMensagem || null;
  let midia = 'Padrão do Tico';
  if (cfg?.banMidia) {
    if (cfg.banMidiaGif) midia = 'GIF personalizado';
    else if (cfg.banMidiaTipo === 'image') midia = 'Imagem personalizada';
    else if (cfg.banMidiaTipo === 'video') midia = 'Vídeo personalizado';
  }

  await sock.sendMessage(jid, {
    text:
      '🔨 *CONFIGURAÇÃO DO /BAN*\n\n' +
      '*Mensagem:* ' + (mensagem ? 'Personalizada' : 'Padrão do Tico') + '\n' +
      (mensagem ? mensagem + '\n' : '') +
      '*Mídia visual:* ' + midia + '\n' +
      '*Áudio complementar:* Padrão do Tico\n\n' +
      'Personalizar texto: *' + prefixo + 'legendaban <mensagem>*\n' +
      'Personalizar mídia: responda a uma imagem, vídeo ou GIF com *' + prefixo + 'fundoban*\n' +
      'Restaurar tudo: *' + prefixo + 'banpadrao*',
  }, { quoted: msg });
}

async function handleBanPadrao(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'banpadrao')) return;

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    {
      $unset: {
        banMensagem: 1,
        banMidia: 1,
        banMidiaTipo: 1,
        banMidiaMime: 1,
      },
      $set: { banMidiaGif: false },
    },
    { upsert: true },
  );

  await sock.sendMessage(jid, {
    text: '✅ Personalizações do /ban removidas. O Tico voltou a usar a mensagem e as mídias originais.',
  }, { quoted: msg });
}

module.exports = {
  handleLegendaBan,
  handleFundoBan,
  handleBanConfig,
  handleBanPadrao,
  obterConfigBan,
  identificarMidia,
  substituirMarcadoresBan,
  extrairArgumentos,
  LIMITE_MSG_BAN,
  LIMITE_MIDIA_BAN,
};
