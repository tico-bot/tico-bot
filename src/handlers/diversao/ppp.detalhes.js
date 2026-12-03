'use strict';

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { unwrapMessageContent } = require('../../utils/message-content');
const sharp = require('sharp');
const PPPPerfil = require('../../models/PPPPerfil');
const {
  idsUnicos,
  formatarPerfilPPP,
  obterSexoPPP,
  obterGeneroPPP,
  normalizarOpcao,
  sanitizarTexto,
} = require('../../utils/ppp');
const {
  isGroupJid,
  responder,
  responderPrivado,
  localizarPerfilDoUsuario,
  idsDoPerfil,
} = require('./ppp.shared');

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 360 * 1024;
const logger = { level: 'silent' };

function extrairImagem(msg, content, jid) {
  const mensagem = unwrapMessageContent(content) || content;
  const contextInfo = mensagem?.extendedTextMessage?.contextInfo ||
    mensagem?.imageMessage?.contextInfo;
  const imagemAtual = mensagem?.imageMessage;
  if (imagemAtual) return { imageMsg: imagemAtual, sourceMsg: msg };

  const quotedRaw = contextInfo?.quotedMessage;
  const quoted = quotedRaw ? unwrapMessageContent(quotedRaw) : null;
  if (quoted?.imageMessage && contextInfo?.stanzaId) {
    return {
      imageMsg: quoted.imageMessage,
      sourceMsg: {
        key: {
          remoteJid: contextInfo.remoteJid || jid,
          id: contextInfo.stanzaId,
          fromMe: false,
          ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
        },
        message: quoted,
      },
    };
  }
  return { imageMsg: null, sourceMsg: null };
}

async function processarFoto(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_INPUT_BYTES) {
    throw new Error('A imagem precisa ter até 8 MB.');
  }
  const imagem = sharp(buffer, { limitInputPixels: 40_000_000 }).rotate();
  const metadata = await imagem.metadata();
  if (!metadata.width || !metadata.height || !['jpeg', 'png', 'webp', 'heif', 'avif', 'tiff', 'gif'].includes(metadata.format)) {
    throw new Error('Formato de imagem não suportado.');
  }
  const resultado = await imagem
    .resize(640, 640, { fit: 'cover', position: 'attention', withoutEnlargement: true })
    .webp({ quality: 76, effort: 4 })
    .toBuffer();
  if (resultado.length > MAX_OUTPUT_BYTES) {
    throw new Error('A imagem ficou maior que o limite de 360 KB mesmo após a compressão. Escolha uma foto mais simples.');
  }
  return resultado;
}

async function handleFotoPPP(sock, msg, jid, senderJid, aliases, args, content) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Use !fotoppp dentro do grupo em que o seu perfil PPP está cadastrado.', msg);
    return;
  }

  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) {
    await responder(sock, jid, 'Você ainda não tem perfil PPP neste grupo. Use !regppp <idade> [apelido].', msg);
    return;
  }

  const escolha = normalizarOpcao(args);
  if (escolha === 'whatsapp') {
    perfil.fotoTipo = 'whatsapp';
    perfil.set('fotoCustom', undefined);
    perfil.markModified('fotoCustom');
    await perfil.save();
    await responder(sock, jid, '🖼️ Seu PPP agora usa a foto de perfil do WhatsApp. Ela será consultada quando alguém abrir seu perfil.', msg);
    return;
  }

  if (['remover', 'nenhuma', 'sem-foto', 'none'].includes(escolha)) {
    perfil.fotoTipo = 'none';
    perfil.set('fotoCustom', undefined);
    perfil.markModified('fotoCustom');
    await perfil.save();
    await responder(sock, jid, '🖼️ A foto foi removida do seu perfil PPP.', msg);
    return;
  }

  const { imageMsg, sourceMsg } = extrairImagem(msg, content, jid);
  if (!imageMsg || !sourceMsg) {
    await responder(sock, jid,
      '🖼️ *FOTO DO PERFIL PPP*\\n\\n' +
      '• Envie uma foto com a legenda *!fotoppp* para defini-la como imagem personalizada.\\n' +
      '• Use *!fotoppp whatsapp* para utilizar sua foto atual do WhatsApp.\\n' +
      '• Use *!fotoppp remover* para ficar sem foto.\\n\\n' +
      'Também pode responder a uma foto com !fotoppp.',
      msg);
    return;
  }

  const tamanhoDeclarado = Number(imageMsg.fileLength || 0);
  if (tamanhoDeclarado > MAX_INPUT_BYTES) {
    await responder(sock, jid, '❌ A imagem ultrapassa o limite de 8 MB.', msg);
    return;
  }

  try {
    const baixada = await downloadMediaMessage(
      sourceMsg,
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage }
    );
    const foto = await processarFoto(baixada);
    perfil.fotoCustom = foto;
    perfil.fotoTipo = 'custom';
    await perfil.save();
    await responder(sock, jid, '✅ Foto personalizada definida! Ela será mostrada nos seus perfis PPP.', msg);
  } catch (error) {
    console.error('[PPP] Erro ao definir foto:', error.message);
    await responder(sock, jid, '❌ Não consegui guardar essa foto. ' + error.message, msg);
  }
}

async function atualizarPerfil(sock, msg, jid, senderJid, aliases) {
  if (!isGroupJid(jid)) {
    await responder(sock, jid, 'Use este comando no grupo em que seu perfil PPP está cadastrado.', msg);
    return null;
  }
  const perfil = await localizarPerfilDoUsuario(jid, idsUnicos(senderJid, aliases));
  if (!perfil) {
    await responder(sock, jid, 'Você ainda não tem perfil PPP neste grupo. Use !regppp <idade> [apelido].', msg);
    return null;
  }
  return perfil;
}

async function handleSexoPPP(sock, msg, jid, senderJid, aliases, args) {
  const perfil = await atualizarPerfil(sock, msg, jid, senderJid, aliases);
  if (!perfil) return;

  const valor = normalizarOpcao(args);
  if (['limpar', 'remover', 'nao-informar', 'nao-informado'].includes(valor)) {
    perfil.sexo = null;
    await perfil.save();
    await responder(sock, jid, '✅ O campo sexo foi removido do seu perfil. Ele não será exibido.', msg);
    return;
  }

  const sexo = obterSexoPPP(valor);
  if (!sexo) {
    await responder(sock, jid,
      '⚧️ Informe uma opção: *masculino*, *feminino* ou *intersexo*.\\n' +
      'Use *!sexoppp limpar* para não exibir essa informação.',
      msg);
    return;
  }

  perfil.sexo = sexo;
  await perfil.save();
  await responder(sock, jid, '✅ Campo sexo atualizado. Esta informação aparecerá no seu perfil PPP.', msg);
}

async function handleGeneroPPP(sock, msg, jid, senderJid, aliases, args) {
  const perfil = await atualizarPerfil(sock, msg, jid, senderJid, aliases);
  if (!perfil) return;

  const texto = String(args || '').trim();
  const partes = texto.split(/\s+/);
  const opcao = normalizarOpcao(partes.shift());
  if (['limpar', 'remover', 'nao-informar', 'nao-informado'].includes(opcao)) {
    perfil.genero = null;
    perfil.generoOutro = '';
    await perfil.save();
    await responder(sock, jid, '✅ O campo gênero foi removido do seu perfil. Ele não será exibido.', msg);
    return;
  }

  const genero = obterGeneroPPP(opcao);
  if (!genero) {
    await responder(sock, jid,
      '🧭 Informe uma opção: *homem*, *mulher*, *não-binário*, *agênero* ou *outro <descrição>*.' +
      '\\nUse *!generoppp limpar* para não exibir essa informação.',
      msg);
    return;
  }

  const descricao = sanitizarTexto(partes.join(' '), 40);
  if (genero === 'outro' && !descricao) {
    await responder(sock, jid, 'Escreva uma descrição curta após *outro*. Exemplo: !generoppp outro minha identidade.', msg);
    return;
  }
  if (genero !== 'outro' && descricao) {
    await responder(sock, jid, 'Para escolher uma identidade diferente, use *!generoppp outro <descrição>*. Para as opções comuns, envie apenas o nome.', msg);
    return;
  }

  perfil.genero = genero;
  perfil.generoOutro = genero === 'outro' ? descricao.slice(0, 40) : '';
  await perfil.save();
  await responder(sock, jid, '✅ Campo gênero atualizado. Esta informação aparecerá no seu perfil PPP.', msg);
}

async function enviarPerfilPPP(sock, destino, perfil, prefixo = '!') {
  const legenda = formatarPerfilPPP(perfil, prefixo || '!');
  try {
    if (perfil.fotoTipo === 'custom') {
      const completo = await PPPPerfil.findById(perfil._id).select('+fotoCustom').lean();
      const foto = completo?.fotoCustom;
      if (foto && (Buffer.isBuffer(foto) || foto?.buffer)) {
        await sock.sendMessage(destino, {
          image: Buffer.isBuffer(foto) ? foto : Buffer.from(foto),
          mimetype: 'image/webp',
          caption: legenda,
        });
        return true;
      }
    }

    if (perfil.fotoTipo !== 'none' && typeof sock.profilePictureUrl === 'function') {
      for (const id of idsDoPerfil(perfil)) {
        try {
          const url = await sock.profilePictureUrl(id, 'image');
          if (!url) continue;
          await sock.sendMessage(destino, {
            image: { url },
            caption: legenda,
          });
          return true;
        } catch {
          // A foto pode estar oculta pelas opções de privacidade do WhatsApp.
        }
      }
    }
  } catch (error) {
    console.warn('[PPP] Não consegui enviar a foto do perfil:', error.message);
  }

  await sock.sendMessage(destino, { text: legenda });
  return false;
}

module.exports = {
  handleFotoPPP,
  extrairImagem,
  handleSexoPPP,
  handleGeneroPPP,
  enviarPerfilPPP,
  processarFoto,
};
