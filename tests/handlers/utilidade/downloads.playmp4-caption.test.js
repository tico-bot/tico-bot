'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { _buildPlayMp4Caption } = require('../../../src/handlers/utilidade/downloads');

test('/playmp4 apresenta o vídeo com cabeçalho e separador compactos', () => {
  const caption = _buildPlayMp4Caption({
    title: 'Lana Del Rey - Ultraviolence (Audio)',
    uploader: 'Lana Del Rey',
    duration: 253,
    view_count: 38155630,
    like_count: 326396,
    comment_count: 9700,
    width: 640,
    height: 360,
    fps: 25,
    upload_date: '20140604',
    tags: ['Lana Del Rey', 'Lana', 'Del', 'Rey', 'LDR'],
    webpage_url: 'https://www.youtube.com/watch?v=EJSk2RySqKg',
  }, {}, 4.4 * 1024 * 1024);

  const linhas = caption.split(String.fromCharCode(10));
  const cabecalho = '┏━ 🎬 VÍDEO PRONTO ━┓';
  const separador = `┋${'━'.repeat(Math.max(1, stringWidth(cabecalho) - 1))}`;

  assert.equal(linhas[0], cabecalho);
  assert.equal(linhas.at(-1), separador);
  assert.equal(linhas.filter(linha => linha === cabecalho).length, 1);

  for (const trecho of [
    'Plataforma:* YouTube',
    'Título:* Lana Del Rey - Ultraviolence (Audio)',
    'Artista/Canal:* Lana Del Rey',
    'Duração:* 4:13',
    'Postado em:* 04/06/2014',
    'Resolução:* 640x360',
    'FPS:* 25 fps',
    'Tamanho:* 4.4 MB',
    'Views:* 38.155.630',
    'Curtidas:* 326.396',
    'Comentários:* 9.700',
    '#Lana Del Rey #Lana #Del #Rey #LDR',
    'https://www.youtube.com/watch?v=EJSk2RySqKg',
  ]) {
    assert.ok(caption.includes(trecho), `A legenda deve conter: ${trecho}`);
  }

  assert.doesNotMatch(caption, /VÍDEO DA MÚSICA PRONTO|⋆｡𖦹|⭒/u);
});
