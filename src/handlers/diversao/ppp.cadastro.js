'use strict';
const { PPP_SITE_URL } = require('../../utils/ppp-site');

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const {
  PPPPerfil, idsUnicos, responder, isGroupJid,
} = require('./ppp.shared');
const {
  obterFaixaEtaria, sanitizarTexto, gerarCodigoPPP,
  normalizarOpcao, obterSexoPPP, obterGeneroPPP,
} = require('../../utils/ppp');
const { extrairImagem, processarFoto } = require('./ppp.detalhes');
const pppApi = require('../../routes/api.ppp');
const pppApiShared = require('../../routes/ppp-api.shared');
const identidade = require('../../utils/identity');

const SESSAO_TTL_MS = 30 * 60 * 1000;
const sessoesCadastro = new Map();
const logger = { level: 'silent' };

function localizarSessao(aliases) {
  const ids = new Set(idsUnicos(aliases));
  const agora = Date.now();
  for (const [key, sessao] of sessoesCadastro) {
    if (agora - sessao.updatedAt > SESSAO_TTL_MS) {
      sessoesCadastro.delete(key);
      continue;
    }
    if (sessao.identificadores.some(id => ids.has(id))) {
      sessao.updatedAt = agora;
      return { key, sessao };
    }
  }
  return null;
}

function limparSessao(aliases) {
  const encontrada = localizarSessao(aliases);
  if (encontrada) sessoesCadastro.delete(encontrada.key);
  return Boolean(encontrada);
}

function temCadastroPendente(aliases) {
  return Boolean(localizarSessao(aliases));
}

function obterTexto(caption) {
  return String(caption || '').trim();
}

function pular(texto) {
  return ['pular', 'nenhum', 'nenhuma', 'nao', 'não', '-'].includes(normalizarOpcao(texto));
}

function promptEtapa(etapa, prefixo = '!') {
  const prompts = {
    nome: '🪪 *CADASTRO PPP — 1/9: APELIDO*\n\nComo você quer aparecer no seu perfil? Informe um apelido de 1 a 32 caracteres.',
    idade: '🎂 *2/9: IDADE DECLARADA*\n\nInforme sua idade inteira, de 13 a 100 anos. A separação entre 13–17 e 18+ é automática.',
    bio: '📝 *3/9: APRESENTAÇÃO*\n\nEscreva uma breve apresentação (até 160 caracteres) ou envie *pular*.',
    sexo: '⚧️ *4/9: SEXO (OPCIONAL)*\n\nEscolha: *masculino*, *feminino*, *intersexo* ou *pular*.',
    genero: '🧭 *5/9: IDENTIDADE DE GÊNERO (OPCIONAL)*\n\nEscolha: *homem*, *mulher*, *não-binário*, *agênero*, *outro* ou *pular*.',
    generoOutro: 'Descreva sua identidade de gênero em até 40 caracteres.',
    preferencia: '💞 *6/9: PREFERÊNCIA DE DESCOBERTA*\n\nEscolha: *todos*, *homem*, *mulher*, *não-binário*, *agênero* ou *outro*. Envie *pular* para aceitar todos.',
    filtro: '🔎 *7/9: FILTRO DE IDADE (OPCIONAL)*\n\nInforme um intervalo, por exemplo *20-30*, ou envie *pular*. O intervalo precisa ficar dentro da sua faixa etária.',
    orientacao: '💜 *8/9: ORIENTAÇÃO (OPCIONAL · 18+)*\n\nEscolha: *heterossexual*, *homossexual*, *bissexual*, *pansexual*, *assexual*, *demissexual*, *queer*, *outro* ou *pular*.',
    foto: '🖼️ *9/9: FOTO DO PERFIL*\n\nEscolha:\n*1* — Usar sua foto do WhatsApp (ela precisa estar visível para o Tico).\n*2* — Enviar uma foto personalizada na próxima mensagem.\n\nA foto é obrigatória para concluir o cadastro.',
    fotoCustom: '📷 Envie agora uma foto como imagem nesta conversa privada. Ela será comprimida e guardada de forma privada.',
  };
  return prompts[etapa] || ('Envie sua resposta. Para cancelar, use *' + prefixo + 'cancelarppp*.');
}

function proximaEtapa(sessao, etapa) {
  sessao.etapa = etapa;
  sessao.updatedAt = Date.now();
  return promptEtapa(etapa);
}

function resumoCadastro(dados) {
  const faixa = dados.faixaEtaria;
  const linhas = [
    '💘 *CONFIRME SEU CADASTRO PPP*',
    '',
    '👤 Apelido: *' + dados.nome + '*',
    '🎂 Idade declarada: *' + dados.idade + ' anos* (' + faixa + ')',
    '📝 Apresentação: ' + (dados.bio || 'Não informada'),
    '⚧️ Sexo: ' + (dados.sexo || 'Não informado'),
    '🧭 Gênero: ' + (dados.genero === 'outro' ? 'Outro: ' + dados.generoOutro : (dados.genero || 'Não informado')),
    '💞 Preferência: ' + (dados.preferenciaGenero || 'todos'),
    '🔎 Filtro de idade: ' + (dados.idadeBuscaMin === null ? 'Sem filtro' : dados.idadeBuscaMin + '–' + dados.idadeBuscaMax),
    ...(faixa === '18+' ? ['💜 Orientação: ' + (dados.orientacaoSexual || 'Não informada')] : []),
    '🖼️ Foto: ' + (dados.fotoTipo === 'custom' ? 'Personalizada' : 'Foto do WhatsApp'),
    '',
    'O número de telefone fica oculto por padrão. A partilha de contacto não será autorizada automaticamente.',
    '',
    'Responda *SIM* para criar o perfil ou *NÃO* para cancelar.',
  ];
  return linhas.join('\n');
}

async function handleCadastro(sock, msg, jid, senderJid, aliases) {
  if (isGroupJid(jid)) {
    await responder(sock, jid, '🔒 Para proteger seus dados, inicie o cadastro no privado do Tico: envie *!regppp* nesta conversa.', msg);
    return;
  }

  const identificadores = idsUnicos(senderJid, aliases);
  if (!identificadores.length) {
    await responder(sock, jid, 'Não consegui identificar sua conta do WhatsApp. Tente novamente.', msg);
    return;
  }

  const existente = localizarSessao(identificadores);
  if (existente) {
    await responder(sock, jid, 'Você já tem um cadastro em andamento.\n\n' + promptEtapa(existente.sessao.etapa), msg);
    return;
  }

  try {
    await pppApiShared.exigirIdentidadeNaRede(sock, identificadores);
    await pppApi.assertProfileSlotAvailable(PPPPerfil, identificadores);
  } catch (error) {
    await responder(sock, jid, error.message || 'Não foi possível iniciar seu cadastro PPP.', msg);
    return;
  }

  const chave = identificadores.find(id => id.endsWith('@s.whatsapp.net')) || identificadores[0];
  sessoesCadastro.set(chave, {
    identificadores,
    jid,
    etapa: 'nome',
    dados: { preferenciaGenero: 'todos', permitirContato: false, fotoTipo: 'whatsapp' },
    updatedAt: Date.now(),
  });

  await responder(sock, jid, [
    '💘 *BEM-VINDO AO CADASTRO PPP DO TICO*',
    '',
    'Vamos criar seu perfil por esta conversa privada. Você poderá continuar usando o site para cadastrar, editar e administrar seu perfil.',
    'A idade é declarada pelo próprio participante e não é verificada pelo Tico.',
    'Perfis de 13–17 e 18+ permanecem em redes separadas.',
    '',
    promptEtapa('nome'),
    '',
    'A qualquer momento, use *!cancelarppp* para interromper.',
  ].join('\n'), msg);
}

async function finalizarCadastro(sock, msg, jid, sessao) {
  const dados = sessao.dados;
  const fotoCustom = dados.fotoCustom;
  const input = { ...dados };
  delete input.fotoCustom;
  delete input.faixaEtaria;
  if (dados.faixaEtaria !== '18+') delete input.orientacaoSexual;

  await pppApiShared.exigirIdentidadeNaRede(sock, sessao.identificadores);
  await pppApi.assertProfileSlotAvailable(PPPPerfil, sessao.identificadores);
  if (input.fotoTipo === 'whatsapp') {
    await pppApi.exigirFotoWhatsApp(sock, sessao.identificadores);
  }
  const fields = pppApi.validarCadastroPerfil(input, { photoProvided: Buffer.isBuffer(fotoCustom) });

  const userJid = sessao.identificadores.find(id => id.endsWith('@s.whatsapp.net'))
    || sessao.identificadores[0];
  const canonical = identidade.normalizarJidUsuario(userJid) || userJid;

  let criado = null;
  for (let tentativa = 0; tentativa < 4 && !criado; tentativa++) {
    try {
      criado = await PPPPerfil.create({
        userJid: canonical,
        identificadores: sessao.identificadores,
        codigo: gerarCodigoPPP(),
        ...fields,
        ...(fotoCustom ? { fotoCustom } : {}),
      });
    } catch (error) {
      if (error?.code === 11000 && tentativa < 3) {
        await pppApi.assertProfileSlotAvailable(PPPPerfil, sessao.identificadores);
        continue;
      }
      throw error;
    }
  }

  sessoesCadastro.delete(localizarSessao(sessao.identificadores)?.key);
  await responder(sock, jid, [
    '✅ *SEU PERFIL PPP FOI CRIADO!*',
    '',
    '👤 *' + criado.nome + '* · ' + criado.idade + ' anos',
    '🪪 Código: *' + criado.codigo + '*',
    '',
    'Agora você pode participar da descoberta nos grupos em que o Tico está presente.',
    'Use *!meuppp* para consultar seu perfil no grupo e *!ppp* para descobrir perfis.',
    'O site continua disponível para editar seus dados e administrar sua conta:',
    PPP_SITE_URL,
  ].join('\n'), msg);
}

async function handleResposta(sock, msg, jid, senderJid, aliases, caption, content) {
  const encontrada = localizarSessao(idsUnicos(senderJid, aliases));
  if (!encontrada) return false;
  const { key, sessao } = encontrada;
  if (isGroupJid(jid)) return false;

  const texto = obterTexto(caption);
  if (normalizarOpcao(texto) === 'cancelar') {
    sessoesCadastro.delete(key);
    await responder(sock, jid, 'Cadastro PPP cancelado. Quando quiser, envie *!regppp* para começar novamente.', msg);
    return true;
  }

  try {
    switch (sessao.etapa) {
      case 'nome': {
        const nome = sanitizarTexto(texto, 32);
        if (!nome) {
          await responder(sock, jid, 'O apelido precisa ter entre 1 e 32 caracteres. Tente novamente.', msg);
          return true;
        }
        sessao.dados.nome = nome;
        await responder(sock, jid, proximaEtapa(sessao, 'idade'), msg);
        return true;
      }
      case 'idade': {
        const idade = Number(texto);
        const faixa = obterFaixaEtaria(idade);
        if (!faixa) {
          await responder(sock, jid, 'Informe uma idade inteira entre 13 e 100 anos.', msg);
          return true;
        }
        sessao.dados.idade = idade;
        sessao.dados.faixaEtaria = faixa;
        await responder(sock, jid, proximaEtapa(sessao, 'bio'), msg);
        return true;
      }
      case 'bio': {
        sessao.dados.bio = pular(texto) ? '' : sanitizarTexto(texto, 160);
        await responder(sock, jid, proximaEtapa(sessao, 'sexo'), msg);
        return true;
      }
      case 'sexo': {
        const valor = normalizarOpcao(texto);
        sessao.dados.sexo = pular(texto) ? null : obterSexoPPP(valor);
        if (!pular(texto) && !sessao.dados.sexo) {
          await responder(sock, jid, 'Escolha masculino, feminino, intersexo ou pular.', msg);
          return true;
        }
        await responder(sock, jid, proximaEtapa(sessao, 'genero'), msg);
        return true;
      }
      case 'genero': {
        const valor = normalizarOpcao(texto);
        sessao.dados.genero = pular(texto) ? null : obterGeneroPPP(valor);
        if (!pular(texto) && !sessao.dados.genero) {
          await responder(sock, jid, 'Escolha homem, mulher, não-binário, agênero, outro ou pular.', msg);
          return true;
        }
        if (sessao.dados.genero === 'outro') {
          await responder(sock, jid, proximaEtapa(sessao, 'generoOutro'), msg);
          return true;
        }
        sessao.dados.generoOutro = '';
        await responder(sock, jid, proximaEtapa(sessao, 'preferencia'), msg);
        return true;
      }
      case 'generoOutro': {
        const descricao = sanitizarTexto(texto, 40);
        if (!descricao) {
          await responder(sock, jid, 'Escreva uma descrição de até 40 caracteres.', msg);
          return true;
        }
        sessao.dados.generoOutro = descricao;
        await responder(sock, jid, proximaEtapa(sessao, 'preferencia'), msg);
        return true;
      }
      case 'preferencia': {
        const valor = normalizarOpcao(texto);
        sessao.dados.preferenciaGenero = pular(texto) || ['todos', 'qualquer'].includes(valor)
          ? 'todos' : obterGeneroPPP(valor);
        if (!sessao.dados.preferenciaGenero) {
          await responder(sock, jid, 'Escolha todos, homem, mulher, não-binário, agênero, outro ou pular.', msg);
          return true;
        }
        await responder(sock, jid, proximaEtapa(sessao, 'filtro'), msg);
        return true;
      }
      case 'filtro': {
        if (pular(texto)) {
          sessao.dados.idadeBuscaMin = null;
          sessao.dados.idadeBuscaMax = null;
        } else {
          const partes = texto.match(/^(\d{1,3})\s*[-–]\s*(\d{1,3})$/u);
          const min = partes ? Number(partes[1]) : NaN;
          const max = partes ? Number(partes[2]) : NaN;
          const limiteMin = sessao.dados.faixaEtaria === '13-17' ? 13 : 18;
          const limiteMax = sessao.dados.faixaEtaria === '13-17' ? 17 : 100;
          if (!partes || min > max || min < limiteMin || max > limiteMax) {
            await responder(sock, jid, 'Intervalo inválido. Use ' + limiteMin + '-' + limiteMax + ' ou envie pular.', msg);
            return true;
          }
          sessao.dados.idadeBuscaMin = min;
          sessao.dados.idadeBuscaMax = max;
        }
        if (sessao.dados.faixaEtaria === '18+') {
          await responder(sock, jid, proximaEtapa(sessao, 'orientacao'), msg);
        } else {
          sessao.dados.orientacaoSexual = null;
          await responder(sock, jid, proximaEtapa(sessao, 'foto'), msg);
        }
        return true;
      }
      case 'orientacao': {
        const valor = normalizarOpcao(texto);
        const opcoes = {
          heterossexual: 'heterossexual', hetero: 'heterossexual',
          homossexual: 'homossexual', homo: 'homossexual',
          bissexual: 'bissexual', bi: 'bissexual',
          pansexual: 'pansexual', pan: 'pansexual',
          assexual: 'assexual', demissexual: 'demissexual',
          queer: 'queer', outro: 'outro',
        };
        sessao.dados.orientacaoSexual = pular(texto) ? null : opcoes[valor];
        if (!pular(texto) && !sessao.dados.orientacaoSexual) {
          await responder(sock, jid, 'Escolha uma das opções apresentadas ou envie pular.', msg);
          return true;
        }
        await responder(sock, jid, proximaEtapa(sessao, 'foto'), msg);
        return true;
      }
      case 'foto': {
        const valor = normalizarOpcao(texto);
        if (['1', 'whatsapp', 'foto-whatsapp'].includes(valor)) {
          await pppApi.exigirFotoWhatsApp(sock, sessao.identificadores);
          sessao.dados.fotoTipo = 'whatsapp';
          sessao.dados.fotoCustom = null;
          sessao.etapa = 'confirmar';
          await responder(sock, jid, resumoCadastro(sessao.dados), msg);
          return true;
        }
        if (['2', 'personalizada', 'custom'].includes(valor)) {
          await responder(sock, jid, proximaEtapa(sessao, 'fotoCustom'), msg);
          return true;
        }
        await responder(sock, jid, 'Responda 1 para foto do WhatsApp ou 2 para enviar uma foto personalizada.', msg);
        return true;
      }
      case 'fotoCustom': {
        const { imageMsg, sourceMsg } = extrairImagem(msg, content, jid);
        if (!imageMsg || !sourceMsg) {
          await responder(sock, jid, 'Não recebi uma imagem. Envie uma foto como imagem nesta conversa privada.', msg);
          return true;
        }
        const tamanho = Number(imageMsg.fileLength || 0);
        if (tamanho > 8 * 1024 * 1024) {
          await responder(sock, jid, 'A foto precisa ter até 8 MB. Envie outra imagem.', msg);
          return true;
        }
        const buffer = await downloadMediaMessage(sourceMsg, 'buffer', {}, {
          logger,
          reuploadRequest: sock.updateMediaMessage,
        });
        sessao.dados.fotoCustom = await processarFoto(buffer);
        sessao.dados.fotoTipo = 'custom';
        sessao.etapa = 'confirmar';
        await responder(sock, jid, resumoCadastro(sessao.dados), msg);
        return true;
      }
      case 'confirmar': {
        const resposta = normalizarOpcao(texto);
        if (['nao', 'não', 'cancelar'].includes(resposta)) {
          sessoesCadastro.delete(key);
          await responder(sock, jid, 'Cadastro PPP cancelado. Nenhum perfil foi criado.', msg);
          return true;
        }
        if (!['sim', 'confirmar', '1'].includes(resposta)) {
          await responder(sock, jid, 'Responda *SIM* para criar o perfil ou *NÃO* para cancelar.', msg);
          return true;
        }
        await finalizarCadastro(sock, msg, jid, sessao);
        return true;
      }
      default:
        sessoesCadastro.delete(key);
        await responder(sock, jid, 'A etapa do cadastro expirou. Envie *!regppp* para começar novamente.', msg);
        return true;
    }
  } catch (error) {
    console.error('[PPP] Falha no cadastro pelo WhatsApp:', error?.message || error);
    if (sessao.etapa === 'foto') {
      await responder(sock, jid, 'Não consegui usar sua foto do WhatsApp. Você pode escolher *2* e enviar uma foto personalizada.', msg);
      return true;
    }
    await responder(sock, jid, error?.message || 'Não consegui concluir esta etapa. Tente novamente.', msg);
    return true;
  }
}

async function cancelarCadastro(sock, msg, jid, aliases) {
  if (!limparSessao(aliases)) {
    await responder(sock, jid, 'Você não tem um cadastro PPP em andamento.', msg);
    return;
  }
  await responder(sock, jid, 'Cadastro PPP cancelado. Nenhum perfil foi criado.', msg);
}

module.exports = {
  handleCadastro,
  handleResposta,
  cancelarCadastro,
  temCadastroPendente,
};
