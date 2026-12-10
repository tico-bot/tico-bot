'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { _buildTikTokCaption } = require('./downloads');

test('/tiktok usa o cabeçalho padrão e identifica a plataforma', () => {
  const caption = _buildTikTokCaption({
    title: 'Vídeo de teste',
    uploader: 'criador',
    duration: 65,
    view_count: 1200,
    like_count: 80,
    comment_count: 12,
    repost_count: 4,
    upload_date: '20261209',
  }, 1024 * 1024, 'https://www.tiktok.com/@criador/video/123456');

  assert.match(caption, /^📥 \*PUBLICAÇÃO DO TIKTOK BAIXADA\*/);
  assert.match(caption, /Plataforma:\* 🎵 TikTok/);
  assert.match(caption, /Título:\* Vídeo de teste/);
  assert.match(caption, /Canal\/Autor:\* criador/);
  assert.match(caption, /Duração:\* 1:05/);
  assert.match(caption, /Views:\* 1\.200/);
  assert.match(caption, /https:\/\/www\.tiktok\.com/);
  assert.doesNotMatch(caption, /VÍDEO DO TIKTOK BAIXADO/);
});
