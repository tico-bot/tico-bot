'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const {
  extrairArgumentosBoasVindas,
  substituirMarcadoresBoasVindas,
  obterMencaoBoasVindas,
  MENSAGEM_BOAS_VINDAS_PADRAO,
  obterEstadoBoasVindas,
  obterMensagemBoasVindas,
  obterVideoBoasVindasBuffer,
  enviarBoasVindasComVideo,
  processarBemVindo,
  criarAtualizacaoBoasVindasPadrao,
} = require('../../../src/handlers/grupo/configuracao');

test('aceita atalhos curtos para os comandos de ativação e personalização', () => {
  assert.equal(extrairArgumentosBoasVindas('!bv ajuda', 'bv'), 'ajuda');
  assert.equal(extrairArgumentosBoasVindas('!bvtexto off', 'bvtexto'), 'off');
  assert.equal(extrairArgumentosBoasVindas('!legendabv E aí #numerodele#', 'legendabv'), 'E aí #numerodele#');
  assert.equal(extrairArgumentosBoasVindas('!legendabvtexto Olá, #nomedogp#', 'legendabvtexto'), 'Olá, #nomedogp#');
});

test('mant?m os nomes antigos como aliases de compatibilidade', () => {
  assert.equal(extrairArgumentosBoasVindas('!boasvindas on', 'bv'), 'on');
  assert.equal(extrairArgumentosBoasVindas('!boasvindastexto off', 'bvtexto'), 'off');
  assert.equal(extrairArgumentosBoasVindas('!legendaboasvindas Teste', 'legendabv'), 'Teste');
  assert.equal(extrairArgumentosBoasVindas('!legendabvtexto Teste', 'legendabvtexto'), 'Teste');
});

test('substitui os marcadores de número, nome e descrição do grupo', () => {
  const texto = substituirMarcadoresBoasVindas(
    'Oi #numerodele#! Bem-vindo ao #nomedogp#! Regras: #descrição#',
    '5511999999999',
    'Grupo Tico',
    'Respeite todos'
  );

  assert.equal(
    texto,
    'Oi @5511999999999! Bem-vindo ao Grupo Tico! Regras: Respeite todos'
  );
});

test('a saudação padrão marca o novo usuário usando PN ou LID', () => {
  const pn = obterMencaoBoasVindas('5511999999999@s.whatsapp.net');
  assert.deepEqual(pn, {
    jid: '5511999999999@s.whatsapp.net',
    numero: '5511999999999',
    mentions: ['5511999999999@s.whatsapp.net'],
  });

  const lid = obterMencaoBoasVindas('123456789@lid', [], {
    pnJid: null,
    lidJid: '123456789@lid',
    number: 'N/D',
  });
  assert.deepEqual(lid, {
    jid: '123456789@lid',
    numero: '123456789',
    mentions: ['123456789@lid'],
  });

  const comAliasPn = obterMencaoBoasVindas(
    '123456789@lid',
    ['5511888888888@s.whatsapp.net', '123456789@lid'],
    { pnJid: null, lidJid: '123456789@lid' }
  );
  assert.equal(comAliasPn.jid, '5511888888888@s.whatsapp.net');
  assert.deepEqual(comAliasPn.mentions, ['5511888888888@s.whatsapp.net']);

  const mensagem = substituirMarcadoresBoasVindas(
    MENSAGEM_BOAS_VINDAS_PADRAO,
    lid.numero,
    'Grupo Tico',
    ''
  );
  const linhasMensagem = mensagem.split('\n');
  const stringWidth = require('string-width');
  assert.equal(linhasMensagem[0], '┏━ CHEGOU GENTE NOVA ━┓');
  assert.equal(stringWidth(linhasMensagem[0]), stringWidth(linhasMensagem.at(-1)));
  assert.doesNotMatch(linhasMensagem.slice(0, 3).join('\n'), /𖦹|⭒/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /┋✦﹝[^﹞]+﹞/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /┋✦ CHEGOU GENTE NOVA ✦/u);
  assert.ok(juntarContinuacoesVisuais(mensagem).includes('┋• 👋 E aí, @123456789!'));
  assert.ok(lid.mentions.includes(lid.jid));
});

test('aceita a variante sem acento do marcador de descrição e o marcador legado {nome}', () => {
  const texto = substituirMarcadoresBoasVindas(
    'Olá {nome}! Leia: #descricao#',
    '5511888888888',
    'Grupo',
    'Sem spam'
  );

  assert.equal(texto, 'Olá @5511888888888! Leia: Sem spam');
});

test('usa valores de fallback quando não há metadados do grupo', () => {
  const texto = substituirMarcadoresBoasVindas(
    '#nomedogp# — #descrição#',
    '',
    '',
    ''
  );

  assert.equal(texto, 'este grupo — Descrição não definida.');
});

test('ativa o modo texto padrão quando o grupo ainda não tem configuração', () => {
  assert.deepEqual(obterEstadoBoasVindas(null), {
    ativo: true,
    foto: false,
    texto: true,
    legado: false,
  });
});

test('respeita o desligamento geral das boas-vindas', () => {
  assert.deepEqual(obterEstadoBoasVindas({ boasVindas: false }), {
    ativo: false,
    foto: false,
    texto: false,
    legado: false,
  });
});

test('não envia a saudação automática em grupos no modo grátis', async () => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const findOneOriginal = GrupoConfig.findOne;
  const envios = [];
  let consultaConfig = false;

  GrupoConfig.findOne = () => {
    consultaConfig = true;
    throw new Error('A configuração não deveria ser consultada no modo grátis.');
  };

  try {
    await processarBemVindo({
      async sendMessage(...args) { envios.push(args); },
    }, 'grupo-gratis@g.us', '5511999999999@s.whatsapp.net', 'Visitante', [], {
      getGroupAccessStatus: async jid => {
        assert.equal(jid, 'grupo-gratis@g.us');
        return 'limited';
      },
    });
  } finally {
    GrupoConfig.findOne = findOneOriginal;
  }

  assert.equal(consultaConfig, false);
  assert.deepEqual(envios, []);
});

test('preserva o modo com foto e o modo legado quando configurados', () => {
  assert.deepEqual(obterEstadoBoasVindas({
    boasVindas: true,
    boasVindasFotoAtivo: true,
    boasVindasTextoAtivo: false,
  }), {
    ativo: true,
    foto: true,
    texto: false,
    legado: false,
  });

  assert.deepEqual(obterEstadoBoasVindas({
    boasVindas: true,
    bemVindoAtivo: true,
    boasVindasTextoAtivo: false,
  }), {
    ativo: true,
    foto: false,
    texto: false,
    legado: true,
  });
});

test('usa a mensagem padrão e substitui o nome e o grupo', () => {
  const mensagem = obterMensagemBoasVindas(null, 'texto');
  assert.equal(mensagem, MENSAGEM_BOAS_VINDAS_PADRAO);
  assert.match(juntarContinuacoesVisuais(mensagem), /#numerodele#/);
  assert.match(juntarContinuacoesVisuais(mensagem), /#nomedogp#/);
  assert.match(juntarContinuacoesVisuais(mensagem), /visualização única/i);
  assert.match(juntarContinuacoesVisuais(mensagem), /idade/i);
  assert.match(juntarContinuacoesVisuais(mensagem), /cidade\/estado/i);
  assert.ok(mensagem.includes('\n'));
  assert.equal(mensagem.includes('\\n'), false);

  const final = substituirMarcadoresBoasVindas(
    mensagem,
    '5511999999999',
    'Comunidade Tico',
    '',
    'Visitante'
  );
  assert.match(final, /^┏━ CHEGOU GENTE NOVA ━┓\n/u);
  assert.doesNotMatch(final, /┋✦﹝[^﹞]+﹞/u);
  assert.ok(final.includes('┋• 👋 E aí, @5511999999999!'));
  assert.ok(final.includes('@5511999999999'));
  assert.match(final, /Comunidade Tico/);
});

test('a mensagem personalizada do grupo substitui o texto padrão', () => {
  assert.equal(
    obterMensagemBoasVindas({ boasVindasTextoMensagem: 'Olá, {nome}!' }, 'texto'),
    'Olá, {nome}!'
  );
});

test('reset clears custom media and captions without disabling welcome messages', () => {
  const atualizacao = criarAtualizacaoBoasVindasPadrao();
  assert.deepEqual(atualizacao.$unset, {
    boasVindasFotoMensagem: 1,
    boasVindasTextoMensagem: 1,
    bemVindoMensagem: 1,
    boasVindasFotoFundo: 1,
    boasVindasMidia: 1,
    boasVindasMidiaTipo: 1,
    boasVindasMidiaMime: 1,
  });
  assert.deepEqual(atualizacao.$set, { boasVindasMidiaGif: false });
  assert.equal('boasVindas' in atualizacao.$set, false);
  assert.equal('boasVindas' in atualizacao.$unset, false);
});

test('carrega o vídeo padrão e envia a saudação na legenda', async () => {
  const video = obterVideoBoasVindasBuffer();
  assert.ok(Buffer.isBuffer(video));
  assert.ok(video.length > 0);

  const envios = [];
  const sock = {
    async sendMessage(jid, payload) {
      envios.push({ jid, payload });
    },
  };

  await enviarBoasVindasComVideo(sock, 'grupo@g.us', 'Olá! Apresente-se.', {
    mentions: ['5511999999999@s.whatsapp.net'],
  });

  assert.equal(envios.length, 1);
  assert.equal(envios[0].jid, 'grupo@g.us');
  assert.equal(envios[0].payload.mimetype, 'video/mp4');
  assert.equal(envios[0].payload.caption, 'Olá! Apresente-se.');
  assert.deepEqual(envios[0].payload.mentions, ['5511999999999@s.whatsapp.net']);
  assert.ok(Buffer.isBuffer(envios[0].payload.video));
});

test('mídia personalizada substitui o vídeo e a legenda padrão', async () => {
  const envios = [];
  const sock = { async sendMessage(jid, payload) { envios.push(payload); } };
  const imagemPersonalizada = Buffer.from('imagem-escolhida-pelo-administrador');

  await enviarBoasVindasComVideo(sock, 'grupo@g.us', '', {
    midiaPersonalizada: { buffer: imagemPersonalizada, tipo: 'image', mimetype: 'image/jpeg' },
  });

  assert.equal(envios.length, 1);
  assert.deepEqual(envios[0].image, imagemPersonalizada);
  assert.equal('video' in envios[0], false);
  assert.equal('caption' in envios[0], false);
});

test('vídeo personalizado usa somente a legenda definida pelo administrador', async () => {
  const envios = [];
  const sock = { async sendMessage(jid, payload) { envios.push(payload); } };
  const videoPersonalizado = Buffer.from('video-escolhido');

  await enviarBoasVindasComVideo(sock, 'grupo@g.us', 'Minha legenda', {
    midiaPersonalizada: { buffer: videoPersonalizado, tipo: 'video', mimetype: 'video/mp4' },
  });

  assert.equal(envios.length, 1);
  assert.deepEqual(envios[0].video, videoPersonalizado);
  assert.equal(envios[0].caption, 'Minha legenda');
  assert.equal(envios[0].mimetype, 'video/mp4');
});

test('GIF personalizado é enviado como vídeo animado sem anexar o padrão', async () => {
  const envios = [];
  const sock = { async sendMessage(jid, payload) { envios.push(payload); } };
  const gifPersonalizado = Buffer.from('gif-escolhido');

  await enviarBoasVindasComVideo(sock, 'grupo@g.us', '', {
    midiaPersonalizada: { buffer: gifPersonalizado, tipo: 'video', mimetype: 'video/mp4', gif: true },
  });

  assert.equal(envios.length, 1);
  assert.deepEqual(envios[0].video, gifPersonalizado);
  assert.equal(envios[0].gifPlayback, true);
  assert.equal('caption' in envios[0], false);
});
