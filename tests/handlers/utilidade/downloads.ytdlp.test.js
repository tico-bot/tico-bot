'use strict';

const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const test = require('node:test');
const {
  _normalizeYoutubeCookies,
  _normalizeInstagramCookies,
  _createInstagramCookieContext,
  _normalizeXCookies,
  _createXCookieContext,
  _isXUrl,
  _buildXVideoArgs,
  _parseYtDlpJson,
  _isYouTubeTarget,
  _getYtDlpUserError,
  _getMusicNotFoundMessage,
  _findPendingMusicForMessage,
  _storePendingMusicForMessage,
  _createYoutubeCookieContext,
  _normalizeTikTokCookies,
  _createTikTokCookieContext,
  _argsWithoutYoutubeCookies,
  _listTiktokPhotoFiles,
  _isTikTokPhotoUrl,
  _buildTikTokPhotoArgs,
  _buildTikTokPhotoCaption,
  _formatTikTokPhotoDate,
  _buildTikTokPhotoAudioArgs,
  _listTikTokAudioFiles,
  _getQuotedVideoContext,
  _buildTikTokVideoArgs,
  _getSplayPlatform,
  _buildSplayVideoArgs,
  _formatarResultadoPlay,
  _enviarApresentacaoPlay,
} = require('../../../src/handlers/utilidade/downloads');

const COOKIE_HEADER = '# Netscape HTTP Cookie File';
const YOUTUBE_COOKIE = '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\ttest-session-value';
const TIKTOK_COOKIE = '.tiktok.com\tTRUE\t/\tTRUE\t1893456000\tsid_tt\ttest-tiktok-session';
const X_COOKIE = '.x.com\tTRUE\t/\tTRUE\t1893456000\tauth_token\ttest-x-session';

test('/splay reconhece links HTTPS das redes sociais autorizadas e rejeita domínios parecidos', () => {
  assert.equal(_getSplayPlatform('https://www.tiktok.com/@user/video/123'), 'tiktok');
  assert.equal(_getSplayPlatform('https://vm.tiktok.com/abc'), 'tiktok');
  assert.equal(_getSplayPlatform('instagram.com/reel/abc'), 'instagram');
  assert.equal(_getSplayPlatform('https://youtube.com/shorts/abc'), 'youtube');
  assert.equal(_getSplayPlatform('https://youtu.be/abc'), 'youtube');
  assert.equal(_getSplayPlatform('https://fb.watch/abc'), 'facebook');
  assert.equal(_getSplayPlatform('https://m.facebook.com/reel/abc'), 'facebook');
  assert.equal(_getSplayPlatform('https://x.com/user/status/123'), 'x');
  assert.equal(_getSplayPlatform('https://mobile.twitter.com/user/status/123'), 'x');
  assert.equal(_getSplayPlatform('http://instagram.com/reel/abc'), null);
  assert.equal(_getSplayPlatform('https://instagram.com.evil.example/reel/abc'), null);
  assert.equal(_getSplayPlatform('https://not-tiktok.com/video/123'), null);
  assert.equal(_getSplayPlatform('https://youtube.com.evil.example/watch?v=123'), null);
});

test('/splay monta argumentos limitados para baixar vídeo com áudio das plataformas suportadas', () => {
  const args = _buildSplayVideoArgs({
    baseArgs: ['--print-json'],
    cookieFilePath: 'C:\\\\temp\\\\social-cookies.txt',
    outputPath: 'C:\\\\temp\\\\splay.%(ext)s',
    link: 'https://www.tiktok.com/@user/video/123',
  });

  assert.ok(args.includes('--no-playlist'));
  assert.ok(args.includes('--max-filesize'));
  assert.equal(args[args.indexOf('--max-filesize') + 1], '80m');
  assert.equal(args[args.indexOf('--match-filter') + 1], 'duration <= 35');
  assert.equal(args[args.indexOf('--cookies') + 1], 'C:\\\\temp\\\\social-cookies.txt');
  assert.equal(args.at(-1), 'https://www.tiktok.com/@user/video/123');

  const xArgs = _buildSplayVideoArgs({
    baseArgs: [],
    cookieFilePath: 'C:\\\\temp\\\\x-cookies.txt',
    outputPath: 'C:\\\\temp\\\\x.%(ext)s',
    link: 'https://x.com/user/status/123',
  });
  assert.equal(xArgs[xArgs.indexOf('-f') + 1], 'bv*+ba/b');
  assert.equal(xArgs[xArgs.indexOf('--cookies') + 1], 'C:\\\\temp\\\\x-cookies.txt');
  assert.equal(xArgs.at(-1), 'https://x.com/user/status/123');

  assert.throws(() => _buildSplayVideoArgs({
    outputPath: 'out.%(ext)s',
    link: 'https://evil.example/video',
  }), /não suportado/);
});


test('valida cookies Netscape do Instagram e rejeita cookies de outros domínios', () => {
  const fixture = COOKIE_HEADER + '\n' + '.instagram.com\tTRUE\t/\tTRUE\t1893456000\tsessionid\ttest-session';
  assert.equal(_normalizeInstagramCookies(fixture), fixture + '\n');
  assert.throws(() => _normalizeInstagramCookies(COOKIE_HEADER + '\n' + YOUTUBE_COOKIE), /Instagram/);
});

test('cria e remove o ficheiro temporário de cookies do Instagram', () => {
  const previous = process.env.INSTAGRAM_COOKIES;
  const fixture = COOKIE_HEADER + '\n' + '.instagram.com\tTRUE\t/\tTRUE\t1893456000\tsessionid\ttest-session';
  process.env.INSTAGRAM_COOKIES = fixture;
  const context = _createInstagramCookieContext('test-instagram-cookie');
  try {
    assert.ok(context.cookieFilePath);
    const fs = require('node:fs');
    assert.equal(fs.readFileSync(context.cookieFilePath, 'utf8'), fixture + '\n');
    context.cleanup();
    assert.equal(fs.existsSync(context.cookieFilePath), false);
  } finally {
    context.cleanup();
    if (previous === undefined) delete process.env.INSTAGRAM_COOKIES;
    else process.env.INSTAGRAM_COOKIES = previous;
  }
});

test('reconhece links HTTPS do X/Twitter sem aceitar domínios parecidos', () => {
  assert.equal(_isXUrl('https://x.com/creator/status/123456789'), true);
  assert.equal(_isXUrl('https://www.x.com/creator/status/123456789'), true);
  assert.equal(_isXUrl('https://mobile.twitter.com/creator/status/123456789'), true);
  assert.equal(_isXUrl('https://twitter.com/creator/status/123456789'), true);
  assert.equal(_isXUrl('https://x.com.evil.example/creator/status/123456789'), false);
  assert.equal(_isXUrl('https://notx.com/creator/status/123456789'), false);
  assert.equal(_isXUrl('http://x.com/creator/status/123456789'), false);
  assert.equal(_isXUrl('not-a-url'), false);
});

test('monta os argumentos específicos para baixar vídeos do X em MP4', () => {
  const outputPath = 'C:\\temp\\x-video.%(ext)s';
  const cookiePath = 'C:\\temp\\x-cookies.txt';
  const link = 'https://x.com/creator/status/123456789';
  const args = _buildXVideoArgs({
    baseArgs: ['--no-playlist', '--max-filesize', '200m'],
    cookieFilePath: cookiePath,
    outputPath,
    link,
  });

  assert.ok(args.includes('--referer'));
  assert.equal(args[args.indexOf('--referer') + 1], 'https://x.com/');
  assert.equal(args[args.indexOf('-f') + 1], 'bv*+ba/b');
  assert.equal(args[args.indexOf('--merge-output-format') + 1], 'mp4');
  assert.equal(args[args.indexOf('--cookies') + 1], cookiePath);
  assert.equal(args[args.indexOf('-o') + 1], outputPath);
  assert.equal(args.at(-1), link);

  assert.throws(() => _buildXVideoArgs({
    outputPath: '',
    link,
  }), /Caminho de saída/);
  assert.throws(() => _buildXVideoArgs({
    outputPath: 'out.mp4',
    link: 'https://x.com.evil.example/status/123',
  }), /Link do X\/Twitter inválido/);
});

test('normaliza cookies Netscape do X e descarta cookies de outros domínios', () => {
  const input = COOKIE_HEADER + '\r\n' + X_COOKIE + '\r\n' +
    '.example.com\tTRUE\t/\tTRUE\t1893456000\tSID\tunrelated\r\n';
  const normalized = _normalizeXCookies(input);

  assert.equal(normalized, COOKIE_HEADER + '\n' + X_COOKIE + '\n');
  assert.equal(normalized.includes('example.com'), false);
  assert.throws(() => _normalizeXCookies(COOKIE_HEADER + '\n' + YOUTUBE_COOKIE), /x.com\/twitter.com/);
});

test('converte cookies JSON e base64 do X para Netscape', () => {
  const json = JSON.stringify([{
    domain: '.x.com',
    hostOnly: false,
    path: '/',
    secure: true,
    httpOnly: true,
    expirationDate: 1893456000,
    name: 'auth_token',
    value: 'test-x-session',
  }]);
  const expected = '# Netscape HTTP Cookie File\n#HttpOnly_.x.com\tTRUE\t/\tTRUE\t1893456000\tauth_token\ttest-x-session\n';

  assert.equal(_normalizeXCookies(json), expected);
  assert.equal(_normalizeXCookies('base64:' + Buffer.from(json, 'utf8').toString('base64')), expected);
  assert.throws(() => _normalizeXCookies('{"invalid":true}'), /lista de cookies/);
});

test('cria e remove ficheiro temporário com X_COOKIES', () => {
  const previousX = process.env.X_COOKIES;
  const previousTwitter = process.env.TWITTER_COOKIES;
  process.env.X_COOKIES = COOKIE_HEADER + '\n' + X_COOKIE;
  delete process.env.TWITTER_COOKIES;
  const context = _createXCookieContext('test-x-cookie-context');

  try {
    assert.ok(context.cookieFilePath);
    const fs = require('node:fs');
    assert.equal(fs.readFileSync(context.cookieFilePath, 'utf8'), COOKIE_HEADER + '\n' + X_COOKIE + '\n');
    context.cleanup();
    assert.equal(fs.existsSync(context.cookieFilePath), false);
  } finally {
    context.cleanup();
    if (previousX === undefined) delete process.env.X_COOKIES;
    else process.env.X_COOKIES = previousX;
    if (previousTwitter === undefined) delete process.env.TWITTER_COOKIES;
    else process.env.TWITTER_COOKIES = previousTwitter;
  }
});

test('identifica vídeo citado em mensagem efémera e monta a chave para descarregar a mídia', () => {
  const msg = {
    key: { remoteJid: '120363000000000000@g.us' },
    message: {
      ephemeralMessage: {
        message: {
          extendedTextMessage: {
            contextInfo: {
              stanzaId: 'video-message-id',
              participant: '5565993354137@s.whatsapp.net',
              fromMe: false,
              quotedMessage: {
                documentWithCaptionMessage: {
                  message: { videoMessage: { mimetype: 'video/mp4' } },
                },
              },
            },
          },
        },
      },
    },
  };

  const quoted = _getQuotedVideoContext(msg, '120363000000000000@g.us');
  assert.ok(quoted);
  assert.equal(quoted.key.remoteJid, '120363000000000000@g.us');
  assert.equal(quoted.key.id, 'video-message-id');
  assert.equal(quoted.key.participant, '5565993354137@s.whatsapp.net');
  assert.equal(quoted.key.fromMe, false);
  assert.ok(quoted.message.videoMessage);
});

test('reconhece vídeo enviado como documento, mas ignora áudio citado', () => {
  const quotedVideo = _getQuotedVideoContext({
    key: { remoteJid: 'chat@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        contextInfo: {
          stanzaId: 'document-video-id',
          quotedMessage: { documentMessage: { mimetype: 'video/mp4' } },
        },
      },
    },
  }, 'chat@s.whatsapp.net');
  assert.ok(quotedVideo);
  assert.equal(quotedVideo.message.documentMessage.mimetype, 'video/mp4');

  const quotedAudio = _getQuotedVideoContext({
    key: { remoteJid: 'chat@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        contextInfo: {
          stanzaId: 'audio-id',
          quotedMessage: { audioMessage: { mimetype: 'audio/ogg' } },
        },
      },
    },
  }, 'chat@s.whatsapp.net');
  assert.equal(quotedAudio, null);
});


test('normaliza cookies Netscape e preserva linhas HttpOnly', () => {
  const input = '\uFEFF' + COOKIE_HEADER + '\r\n' +
    '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-1PSID\ttest-session-value\r\n' +
    YOUTUBE_COOKIE + '\r\n';
  const output = _normalizeYoutubeCookies(input);

  assert.equal(output.endsWith('\n'), true);
  assert.equal(output.includes('\r'), false);
  assert.match(juntarContinuacoesVisuais(output), /#HttpOnly_\.youtube\.com/);
});


test('normaliza cookies TikTok em Netscape e descodifica a versão base64 do .env', () => {
  const fixture = COOKIE_HEADER + '\n' + TIKTOK_COOKIE;
  const encoded = 'base64:' + Buffer.from(fixture, 'utf8').toString('base64');
  const normalized = _normalizeTikTokCookies(encoded);

  assert.equal(normalized, fixture + '\n');
  assert.match(normalized, /\.tiktok\.com\tTRUE\t\/\tTRUE/);
});

test('converte uma exportação JSON de cookies do TikTok para Netscape', () => {
  const json = JSON.stringify([{
    domain: '.tiktok.com',
    hostOnly: false,
    path: '/',
    secure: true,
    httpOnly: true,
    expirationDate: 1893456000,
    name: 'sid_tt',
    value: 'test-tiktok-session',
  }]);
  const normalized = _normalizeTikTokCookies(json);

  assert.match(normalized, /^# Netscape HTTP Cookie File\n/);
  assert.match(normalized, /#HttpOnly_\.tiktok\.com\tTRUE\t\/\tTRUE\t1893456000\tsid_tt\ttest-tiktok-session/);
  assert.throws(() => _normalizeTikTokCookies('{"invalid":true}'), /lista de cookies/);
});

test('cria ficheiro temporário Netscape para o yt-dlp e remove-o ao terminar', () => {
  const previousCookies = process.env.TIKTOK_COOKIES;
  const fixture = COOKIE_HEADER + '\n' + TIKTOK_COOKIE;
  process.env.TIKTOK_COOKIES = 'base64:' + Buffer.from(fixture, 'utf8').toString('base64');
  const context = _createTikTokCookieContext('test-tiktok-cookie-context');

  try {
    assert.ok(context.cookieFilePath);
    const fs = require('node:fs');
    assert.equal(fs.readFileSync(context.cookieFilePath, 'utf8'), fixture + '\n');
    context.cleanup();
    assert.equal(fs.existsSync(context.cookieFilePath), false);
  } finally {
    context.cleanup();
    if (previousCookies === undefined) delete process.env.TIKTOK_COOKIES;
    else process.env.TIKTOK_COOKIES = previousCookies;
  }
});

test('recusa cookies em JSON ou sem entradas do YouTube', () => {
  assert.throws(() => _normalizeYoutubeCookies('{"cookies":[]}'), /formato inválido/);
  assert.throws(() => _normalizeYoutubeCookies(COOKIE_HEADER + '\n.google.com\tTRUE\t/\tTRUE\t1893456000\tSID\tvalue'), /youtube\.com/);
  assert.throws(() => _normalizeYoutubeCookies(''), /vazio/);
});

test('lê JSON de metadados do yt-dlp mesmo com linhas de progresso', () => {
  const metadata = { id: 'abc123', title: 'Teste', duration: 125 };
  const output = '[download] concluído\n' + JSON.stringify(metadata) + '\n';
  assert.deepEqual(_parseYtDlpJson(output), metadata);
  assert.equal(_parseYtDlpJson('sem JSON'), null);
});

test('monta uma única execução real do TikTok com metadados no próprio download', () => {
  const outputPath = 'C:\\temp\\tiktok-video.mp4';
  const cookiePath = 'C:\\temp\\tiktok-cookies.txt';
  const args = _buildTikTokVideoArgs({
    baseArgs: ['--ffmpeg-location', 'C:\\ffmpeg\\bin'],
    cookieFilePath: cookiePath,
    outputPath,
    link: 'https://www.tiktok.com/@creator/video/123456789',
  });

  assert.ok(args.includes('--no-simulate'), 'o download real deve continuar activo junto com --print-json');
  assert.ok(args.includes('--print-json'), 'os metadados devem vir do próprio download');
  assert.ok(!args.includes('--skip-download'), 'não deve executar uma consulta de metadados sem baixar');
  assert.ok(!args.includes('dummy'), 'não deve criar uma segunda saída simulada');
  assert.equal(args.filter(value => value === '--cookies').length, 1);
  assert.equal(args[args.indexOf('--cookies') + 1], cookiePath);
  assert.equal(args[args.indexOf('-o') + 1], outputPath);
  assert.equal(args.at(-1), 'https://www.tiktok.com/@creator/video/123456789');
  assert.ok(args.includes('--ffmpeg-location'));
  assert.ok(args.includes('--merge-output-format'));
});

test('valida URL e caminho de saída ao montar argumentos do TikTok', () => {
  assert.throws(() => _buildTikTokVideoArgs({
    outputPath: 'out.mp4',
    link: 'file:///C:/private.mp4',
  }), /Link do TikTok inválido/);

  assert.throws(() => _buildTikTokVideoArgs({
    outputPath: '',
    link: 'https://www.tiktok.com/@creator/video/123',
  }), /Caminho de saída/);
});

test('identifica pesquisas e URLs do YouTube sem classificar outros serviços', () => {
  assert.equal(_isYouTubeTarget('ytsearch1:calcinha preta official audio'), true);
  assert.equal(_isYouTubeTarget('https://www.youtube.com/watch?v=abc123'), true);
  assert.equal(_isYouTubeTarget('https://youtu.be/abc123'), true);
  assert.equal(_isYouTubeTarget('https://www.tiktok.com/@user/video/123'), false);
});


test('diferencia limite de requisições HTTP 429 de acesso negado HTTP 403', () => {
  assert.match(_getYtDlpUserError('HTTP Error 429: Too Many Requests', 'fallback'), /LIMITE DE BUSCAS ATINGIDO/);
  assert.match(_getYtDlpUserError('ERROR: HTTP Error 403: Forbidden', 'fallback'), /YOUTUBE BLOQUEOU O ACESSO AO ÁUDIO/);
});

test('diferencia cookie rejeitado de bloqueio persistente do YouTube no /play', () => {
  const authError = 'ERROR: [youtube] Sign in to confirm you are not a bot';

  assert.match(
    _getYtDlpUserError(authError, 'fallback', { cookiesProvided: true }),
    /SESSÃO DO YOUTUBE RECUSADA/
  );
  const userMessage = _getYtDlpUserError(authError, 'fallback', {
    cookiesProvided: true,
    retriedWithoutCookies: true,
  });
  assert.match(userMessage, /YOUTUBE TEMPORARIAMENTE INDISPONÍVEL/);
  assert.match(userMessage, /Aguarde um pouco e tente novamente ou pesquise outra faixa/);
  assert.doesNotMatch(userMessage, /YOUTUBE_COOKIES|Render|cookies|conexão\/IP/i);
  assert.match(
    _getYtDlpUserError(authError, 'fallback', { cookiesProvided: false }),
    /YOUTUBE_COOKIES não está configurado/
  );
});


test('localiza a música pendente quando o WhatsApp alterna entre LID e telefone', () => {
  const pendingMusic = new Map();
  const pending = { titulo: 'Música de teste', audioBuffer: Buffer.from('audio') };
  const lidMessage = {
    key: {
      participant: '123456789012345@lid',
      participantPn: '5565993354137:4@s.whatsapp.net',
    },
  };
  const phoneMessage = {
    key: { participant: '5565993354137@s.whatsapp.net' },
  };

  _storePendingMusicForMessage(pendingMusic, lidMessage, pending, 60_000);
  assert.equal(_findPendingMusicForMessage(pendingMusic, phoneMessage), pending);
});

test('normaliza o identificador do remetente quando muda o sufixo do dispositivo', () => {
  const pendingMusic = new Map();
  const pending = { titulo: 'Outra música', audioBuffer: Buffer.from('audio') };
  const firstMessage = { key: { participant: '5565993354137:4@s.whatsapp.net' } };
  const nextMessage = { key: { participant: '5565993354137@s.whatsapp.net' } };

  _storePendingMusicForMessage(pendingMusic, firstMessage, pending, 60_000);
  assert.equal(_findPendingMusicForMessage(pendingMusic, nextMessage), pending);
});

test('a expiração antiga não apaga uma música mais recente do mesmo remetente', async () => {
  const pendingMusic = new Map();
  const msg = { key: { participant: '5565993354137@s.whatsapp.net' } };
  const older = { titulo: 'Antiga' };
  const newer = { titulo: 'Nova' };

  _storePendingMusicForMessage(pendingMusic, msg, older, 20);
  await new Promise(resolve => setTimeout(resolve, 5));
  _storePendingMusicForMessage(pendingMusic, msg, newer, 60_000);
  await new Promise(resolve => setTimeout(resolve, 30));

  assert.equal(_findPendingMusicForMessage(pendingMusic, msg), newer);
});


test('playdoc recupera a música guardada pela identidade LID/telefone e envia o documento', async () => {
  const downloads = require('../../../src/handlers/utilidade/downloads');
  const pendingMusic = new Map();
  const audioBuffer = Buffer.from('audio-de-teste');
  const pending = {
    audioBuffer,
    titulo: 'Música de teste',
    nome: 'busca de teste',
    meta: { title: 'Música de teste', webpage_url: 'https://www.youtube.com/watch?v=abc123' },
  };
  const messageOriginal = {
    key: {
      remoteJid: '120363000000000000@g.us',
      participant: '123456789012345@lid',
      participantPn: '5565993354137@s.whatsapp.net',
    },
  };
  const messagePlayDoc = {
    key: {
      remoteJid: '120363000000000000@g.us',
      participant: '5565993354137:4@s.whatsapp.net',
    },
  };
  const sent = [];
  const sock = {
    sendMessage: async (_jid, content, options) => {
      sent.push({ content, options });
      return {};
    },
  };

  _storePendingMusicForMessage(pendingMusic, messageOriginal, pending, 60_000);
  await downloads.handlePlayDoc(sock, messagePlayDoc, '120363000000000000@g.us', () => '/', pendingMusic);

  const documentMessage = sent.find(item => item.content.document);
  assert.ok(documentMessage, 'playdoc deveria enviar uma mensagem de documento');
  assert.equal(documentMessage.content.document, audioBuffer);
  assert.equal(documentMessage.content.mimetype, 'audio/mpeg');
  assert.equal(documentMessage.content.fileName, 'Música de teste - Tico.mp3');
  assert.ok(sent.some(item => item.content.react?.text === '✅'));
});


test('reutiliza os cookies do YouTube no contexto do playmp4 e remove o ficheiro temporário', () => {
  const previousCookies = process.env.YOUTUBE_COOKIES;
  const cookieFixture = COOKIE_HEADER + '\n' + YOUTUBE_COOKIE;
  process.env.YOUTUBE_COOKIES = cookieFixture;
  const id = 'test-playmp4-cookie-context';
  const context = _createYoutubeCookieContext(id);

  try {
    assert.equal(context.cookieArgs.length, 2);
    assert.equal(context.cookieArgs[0], '--cookies');
    const fs = require('node:fs');
    assert.equal(fs.readFileSync(context.cookieArgs[1], 'utf8'), cookieFixture + '\n');
    context.cleanup();
    assert.equal(fs.existsSync(context.cookieArgs[1]), false);
  } finally {
    context.cleanup();
    if (previousCookies === undefined) delete process.env.YOUTUBE_COOKIES;
    else process.env.YOUTUBE_COOKIES = previousCookies;
  }
});

test('remove apenas os argumentos de cookies ao preparar uma tentativa sem sessão', () => {
  const args = ['--no-playlist', '--cookies', '/tmp/session.txt', '-o', 'out.mp4', 'https://youtube.com/watch?v=abc'];
  assert.deepEqual(_argsWithoutYoutubeCookies(args), ['--no-playlist', '-o', 'out.mp4', 'https://youtube.com/watch?v=abc']);
});


test('identifica e ordena imagens do carrossel do TikTok, ignorando outros ficheiros', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-tiktok-photos-'));

  try {
    for (const name of ['post_10.jpg', 'post_02.png', 'post_1.webp', 'readme.txt', 'video.mp4', 'ignored.gif']) {
      fs.writeFileSync(path.join(dir, name), 'fixture');
    }
    fs.mkdirSync(path.join(dir, 'nested'));
    fs.writeFileSync(path.join(dir, 'nested', 'nested.jpg'), 'fixture');

    const files = _listTiktokPhotoFiles(dir).map(file => path.basename(file));
    assert.deepEqual(files, ['post_1.webp', 'post_02.png', 'post_10.jpg']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('reconhece publicações de fotos do TikTok sem confundir links de vídeo ou outros domínios', () => {
  assert.equal(_isTikTokPhotoUrl('https://www.tiktok.com/@creator/photo/123456789?_r=1'), true);
  assert.equal(_isTikTokPhotoUrl('https://www.tiktok.com/@creator/video/123456789'), false);
  assert.equal(_isTikTokPhotoUrl('https://tiktok.com.evil.example/@creator/photo/123456789'), false);
  assert.equal(_isTikTokPhotoUrl('http://www.tiktok.com/@creator/photo/123456789'), false);
  assert.equal(_isTikTokPhotoUrl('not-a-url'), false);
});

test('monta argumentos do gallery-dl para baixar fotos e guardar os metadados da publicação', () => {
  const link = 'https://www.tiktok.com/@creator/photo/123456789?_r=1';
  const outputDir = 'C:\\\\temp\\\\tiktok-photos';
  const cookiePath = 'C:\\\\temp\\\\tiktok-cookies.txt';
  const args = _buildTikTokPhotoArgs({ outputDir, cookieFilePath: cookiePath, link });

  assert.ok(args.includes('--config-ignore'));
  assert.ok(args.includes('--write-info-json'));
  assert.equal(args[args.indexOf('-D') + 1], outputDir);
  assert.ok(args.includes('extractor.tiktok.photos=true'));
  assert.ok(args.includes('extractor.tiktok.videos=false'));
  assert.ok(args.includes('extractor.tiktok.audio=false'));
  assert.equal(args[args.indexOf('--cookies') + 1], cookiePath);
  assert.equal(args.at(-1), link);
  assert.throws(() => _buildTikTokPhotoArgs({
    outputDir: '',
    link,
  }), /Pasta de saída/);
  assert.throws(() => _buildTikTokPhotoArgs({
    outputDir,
    link: 'https://www.tiktok.com/@creator/video/123456789',
  }), /publicação de fotos/);
});

test('monta legenda completa para carrossel TikTok com os metadados disponíveis', () => {
  const metadata = {
    desc: 'Um exemplo de publicação #Brasil #memes',
    user: 'criador_teste',
    createTime: 1735689600,
    author: { uniqueId: 'criador_teste', nickname: 'Criador de teste' },
    stats: {
      playCount: 12345,
      diggCount: 2345,
      commentCount: 123,
      shareCount: 45,
    },
    textExtra: [{ hashtagName: 'Brasil' }],
    imagePost: {
      images: [
        { imageWidth: 1080, imageHeight: 1350 },
        { imageWidth: 1080, imageHeight: 1350 },
        { imageWidth: 1200, imageHeight: 1600 },
      ],
    },
  };
  const link = 'https://www.tiktok.com/@criador_teste/photo/123456789';
  const caption = _buildTikTokPhotoCaption(metadata, 2 * 1024 * 1024, 3, link);

  assert.match(caption, /^┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓\n┋✦ 📸 ÁLBUM DO TIKTOK BAIXADO ✦\n┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛/u);
  assert.ok(juntarContinuacoesVisuais(caption).includes('📌 *Título:* Um exemplo de publicação'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('👤 *Criador:* @criador_teste'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('📸 *Tipo:* Publicação de fotos'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('🖼️ *Imagens:* 3'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('📅 *Postado em:* 01/01/2025'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('🎞️ *Resolução:* Variadas (1080x1350, 1200x1600)'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('💾 *Tamanho:* 2.0 MB'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('👁️ *Views:* 12.345'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('❤️ *Curtidas:* 2.345'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('💬 *Comentários:* 123'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('🔁 *Compartilhamentos:* 45'));
  assert.ok(juntarContinuacoesVisuais(caption).includes('🏷️ *Tags:* #Brasil #memes'));
  assert.ok(juntarContinuacoesVisuais(caption).includes(link));
  assert.doesNotMatch(juntarContinuacoesVisuais(caption), /Duração:|FPS:/);
});

test('formata a data da publicação de fotos do TikTok em formato brasileiro', () => {
  assert.equal(_formatTikTokPhotoDate(1735689600), '01/01/2025');
  assert.equal(_formatTikTokPhotoDate('20250101'), '01/01/2025');
  assert.equal(_formatTikTokPhotoDate('data inválida'), null);
});

test('monta argumentos do gallery-dl para descarregar apenas o áudio de um post TikTok /photo/', () => {
  const link = 'https://www.tiktok.com/@creator/photo/123456789?_r=1';
  const outputDir = 'C:\\\\temp\\\\tiktok-audio';
  const cookiePath = 'C:\\\\temp\\\\tiktok-cookies.txt';
  const args = _buildTikTokPhotoAudioArgs({ outputDir, cookieFilePath: cookiePath, link });

  assert.ok(args.includes('--config-ignore'));
  assert.equal(args[args.indexOf('-D') + 1], outputDir);
  assert.equal(args[args.indexOf('-f') + 1], '{id}_audio.{extension}');
  assert.ok(args.includes('extractor.tiktok.photos=false'));
  assert.ok(args.includes('extractor.tiktok.videos=false'));
  assert.ok(args.includes('extractor.tiktok.audio=true'));
  assert.equal(args[args.indexOf('--cookies') + 1], cookiePath);
  assert.equal(args.at(-1), link);
  assert.throws(() => _buildTikTokPhotoAudioArgs({
    outputDir,
    link: 'https://www.tiktok.com/@creator/video/123456789',
  }), /publicação de fotos/);
});

test('localiza somente ficheiros de áudio do gallery-dl e ordena-os pelo nome', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-tiktok-audio-test-'));

  try {
    for (const name of ['track_b.mp3', 'track_a.m4a', 'cover.jpg', 'notes.txt', 'track_c.webm']) {
      fs.writeFileSync(path.join(directory, name), 'audio-test');
    }
    assert.deepEqual(
      _listTikTokAudioFiles(directory).map(file => path.basename(file)),
      ['track_a.m4a', 'track_b.mp3', 'track_c.webm']
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('music-not-found message uses the compact decorative frame and real line breaks', () => {
  const message = _getMusicNotFoundMessage('voltei pra putaria');
  assert.match(message, /NÃO ENCONTREI ESSA MÚSICA/);
  assert.match(message, /┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓/);
  assert.match(message, /┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛/);
  assert.ok(message.includes('Não encontrei áudio para *"voltei pra putaria"*.'));
  assert.match(message, /Pesquise pelo título e pelo artista para facilitar a busca!/);
  assert.equal(message.split(String.fromCharCode(10)).length, 6);
  assert.equal(message.includes(String.raw`\n`), false);
});

test('/play usa cabeçalho compacto sem perder detalhes nem opções de recebimento', () => {
  const stringWidth = require('string-width');
  const conteudo = [
    '🎧 *RESULTADO DA BUSCA MUSICAL*',
    '',
    '🔎 *Busca:* _música de teste_',
    '🎵 *Título:* _Título de teste_',
    '👤 *Artista/Canal:* _Artista_',
    '⏱️ *Duração:* 3:42',
    '',
    '*MAIS OPÇÕES*',
    '/playmp4 — receber esta música em vídeo',
    '/playdoc — receber esta faixa como arquivo MP3',
  ].join(String.fromCharCode(10));
  const texto = _formatarResultadoPlay(conteudo);
  const linhas = texto.split(String.fromCharCode(10));
  const cabecalhoCompacto = '┏━ 🎧 MÚSICA ENCONTRADA ━┓';

  assert.equal(linhas[0], cabecalhoCompacto);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.doesNotMatch(linhas.slice(0, 3).join('\n'), /𖦹|⭒|MOLDURA/u);
  assert.match(juntarContinuacoesVisuais(texto), /Título de teste/u);
  assert.match(juntarContinuacoesVisuais(texto), /MAIS OPÇÕES/u);
  assert.ok(juntarContinuacoesVisuais(texto).includes('/playmp4'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('/playdoc'));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /RESULTADO DA BUSCA MUSICAL|RESPOSTA|🔥 Tico 🔥|╔════════/u);
});


test('/play envia a ficha textual antes do menu interactivo, sem depender do Native Flow', async () => {
  const events = [];
  const sock = {
    user: { id: '5511888888888@s.whatsapp.net' },
    async sendMessage(_jid, payload, options) {
      events.push({ type: payload.interactive ? 'interactive' : 'text', payload, options });
      return {};
    },
    async relayMessage(_jid, message, options) {
      events.push({ type: 'interactive', message, options });
      return {};
    },
  };
  const jid = '120363000000000000@g.us';
  const msg = { key: { remoteJid: jid, id: 'play-summary-test' } };

  await _enviarApresentacaoPlay(sock, jid, msg, {
    texto: [
      '🎧 *RESULTADO DA BUSCA MUSICAL*',
      '🎵 *Título:* _Música de teste_',
      '👤 *Artista/Canal:* _Artista de teste_',
    ].join('\n'),
    getPrefix: () => '/',
    modoInterativo: true,
  });

  assert.equal(events.length, 2);
  assert.equal(events[0].type, 'text');
  assert.equal(typeof events[0].payload.text, 'string');
  assert.match(juntarContinuacoesVisuais(events[0].payload.text), /^┏━ 🎧 MÚSICA ENCONTRADA ━┓/u);
  assert.match(juntarContinuacoesVisuais(events[0].payload.text), /Música de teste/u);
  assert.match(juntarContinuacoesVisuais(events[0].payload.text), /\/playmp4/u);
  assert.match(juntarContinuacoesVisuais(events[0].payload.text), /\/playdoc/u);
  assert.equal(events[0].payload.caption, undefined);
  assert.equal(events[0].payload.image, undefined);
  assert.equal(events[0].options.quoted, msg);

  assert.equal(events[1].type, 'interactive');
  assert.equal(
    events[1].payload.interactive.body,
    '🎛️ Escolha como deseja receber esta música.'
  );
  assert.equal(events[1].payload.interactive.nativeFlow.buttons.length, 2);
});

test('/play mantém a ficha e os comandos quando o envio do Native Flow falha', async () => {
  const sent = [];
  const sock = {
    user: { id: '5511888888888@s.whatsapp.net' },
    async sendMessage(_jid, payload) {
      sent.push(payload);
      return {};
    },
    async relayMessage() {
      throw new Error('falha simulada no relay Native Flow');
    },
  };
  const jid = '5511999999999@s.whatsapp.net';
  const msg = { key: { remoteJid: jid, id: 'play-relay-failure-test' } };

  const result = await _enviarApresentacaoPlay(sock, jid, msg, {
    texto: '🎵 *Título:* _Música em cache_',
    getPrefix: () => '!',
    modoInterativo: true,
  });

  assert.equal(result.resumoEnviado, true);
  assert.equal(result.menuEnviado, false);
  assert.equal(sent.length, 1);
  assert.match(juntarContinuacoesVisuais(sent[0].text), /Música em cache/u);
  assert.match(juntarContinuacoesVisuais(sent[0].text), /!playmp4/u);
  assert.match(juntarContinuacoesVisuais(sent[0].text), /!playdoc/u);
  assert.equal(sent[0].text.includes('\\\\' + 'n'), false);
});
