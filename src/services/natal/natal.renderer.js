'use strict';

const {
  MAX_HTML_BYTES,
  renderHtmlToImage,
} = require('../tico-media/html-image-renderer');
const enviarBufferPeloSocket = (sock, jid, payload, opcoes) => sock.sendMessage(jid, payload, opcoes);

const LARGURA_ARVORE = 1080;
const ALTURA_MAXIMA_ARVORE = 1800;
const MAX_PARTICIPANTES_VISIVEIS = 30;
const MAX_TOTAL_FOTOS_BYTES = 300 * 1024;
const MAX_FOTO_BYTES = Math.floor(MAX_TOTAL_FOTOS_BYTES / MAX_PARTICIPANTES_VISIVEIS);
const OPCOES_RENDER = Object.freeze({
  width: LARGURA_ARVORE,
  viewportHeight: 1500,
  maxHeight: ALTURA_MAXIMA_ARVORE,
  timeoutMs: 15000,
});
const LINHAS_ARVORE = Object.freeze([
  { quantidade: 1, largura: 20, topo: 70 },
  { quantidade: 2, largura: 34, topo: 180 },
  { quantidade: 3, largura: 46, topo: 290 },
  { quantidade: 4, largura: 58, topo: 400 },
  { quantidade: 5, largura: 70, topo: 510 },
  { quantidade: 7, largura: 85, topo: 620 },
  { quantidade: 8, largura: 97, topo: 730 },
]);

function escaparHtml(valor) {
  return String(valor ?? '').replace(/[&<>"']/gu, caractere => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[caractere]);
}

function detectarMimeFoto(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'image/webp';
  return null;
}

function obterBufferFoto(participante) {
  const opcoes = [
    participante?.fotoBuffer,
    participante?.foto?.buffer,
    participante?.foto,
    participante?.imagem?.buffer,
    participante?.imagem,
  ];
  const buffer = opcoes.find(Buffer.isBuffer);
  if (buffer) return buffer;

  const dataUrl = participante?.fotoDataUrl;
  if (typeof dataUrl !== 'string') return null;
  const correspondencia = dataUrl.match(/^data:image\/(?:jpeg|png|webp);base64,([a-z0-9+/]+=*)$/iu);
  if (!correspondencia) return null;

  try {
    const decoded = Buffer.from(correspondencia[1], 'base64');
    return detectarMimeFoto(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function obterIniciais(nome, indice) {
  const partes = String(nome || '').trim().split(/\s+/u).filter(Boolean);
  if (!partes.length) return String(indice + 1);
  return (partes.length > 1
    ? partes[0].slice(0, 1) + partes[partes.length - 1].slice(0, 1)
    : partes[0].slice(0, 2)).toLocaleUpperCase('pt-BR');
}

function prepararParticipantes(participantes) {
  const lista = Array.isArray(participantes) ? participantes : [];
  let totalBytesFotos = 0;

  return lista.slice(0, MAX_PARTICIPANTES_VISIVEIS).map((participante, indice) => {
    const nome = String(participante?.nome || participante?.pushName || 'Participante')
      .replace(/[\u0000-\u001f\u007f]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .slice(0, 80) || 'Participante';

    const fotoBuffer = obterBufferFoto(participante);
    let fotoDataUrl = null;
    if (
      fotoBuffer &&
      fotoBuffer.length <= MAX_FOTO_BYTES &&
      totalBytesFotos + fotoBuffer.length <= MAX_TOTAL_FOTOS_BYTES
    ) {
      const mime = detectarMimeFoto(fotoBuffer);
      if (mime) {
        fotoDataUrl = 'data:' + mime + ';base64,' + fotoBuffer.toString('base64');
        totalBytesFotos += fotoBuffer.length;
      }
    }

    return {
      nome,
      nomeHtml: escaparHtml(nome),
      iniciais: escaparHtml(obterIniciais(nome, indice)),
      fotoDataUrl,
    };
  });
}

function montarLinhas(participantes) {
  const linhas = [];
  let cursor = 0;

  LINHAS_ARVORE.forEach((definicao, indiceLinha) => {
    const itens = participantes.slice(cursor, cursor + definicao.quantidade);
    cursor += definicao.quantidade;
    if (!itens.length) return;

    const participantesHtml = itens.map((participante, indice) => {
      const avatar = participante.fotoDataUrl
        ? '<img class="avatar" src="' + participante.fotoDataUrl + '" alt="Foto de ' + participante.nomeHtml + '">'
        : '<span class="avatar avatar-placeholder" aria-label="Sem fotografia">' + participante.iniciais + '</span>';

      return [
        '<div class="participant participant-' + (indiceLinha + 1) + '">',
        '<div class="ornament">',
        '<span class="ornament-shine"></span>',
        avatar,
        '</div>',
        '<span class="participant-name">' + participante.nomeHtml + '</span>',
        '</div>',
      ].join('');
    }).join('');

    linhas.push(
      '<div class="tree-row tree-row-' + (indiceLinha + 1) + '" style="--row-top:' + definicao.topo + 'px;width:' + definicao.largura + '%">' +
      participantesHtml +
      '</div>',
    );
  });

  return linhas.join('');
}

function normalizarDadosArvore(dados = {}) {
  const evento = dados.evento && typeof dados.evento === 'object' ? dados.evento : {};
  const participantes = Array.isArray(dados.participantes) ? dados.participantes : [];
  const totalInformado = Number(dados.totalEnfeites ?? evento.totalEnfeites);
  const totalEnfeites = Number.isSafeInteger(totalInformado) && totalInformado >= 0
    ? Math.max(totalInformado, participantes.length)
    : participantes.length;

  return {
    grupoNome: String(dados.grupoNome || dados.nomeGrupo || evento.nomeGrupo || 'NOSSO GRUPO')
      .replace(/[\u0000-\u001f\u007f]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .slice(0, 70) || 'NOSSO GRUPO',
    participantes,
    totalEnfeites,
  };
}

function gerarArvoreHtml(dados = {}) {
  const normalizado = normalizarDadosArvore(dados);
  const participantes = prepararParticipantes(normalizado.participantes);
  const totalParticipantes = normalizado.totalEnfeites;
  const totalVisiveis = participantes.length;
  const restantes = Math.max(0, totalParticipantes - totalVisiveis);
  const grupoHtml = escaparHtml(normalizado.grupoNome);
  const contador = totalParticipantes.toLocaleString('pt-BR');
  const textoPessoas = totalParticipantes === 1 ? '1 pessoa enfeitando' : contador + ' pessoas enfeitando';
  const textoRestantes = restantes > 0
    ? '<p class="more-participants">+' + restantes.toLocaleString('pt-BR') + ' participantes também fazem parte desta árvore</p>'
    : '';
  const conteudoArvore = totalVisiveis
    ? montarLinhas(participantes)
    : '<div class="empty-tree-message">🌟<br>O primeiro enfeite está à sua espera!<br><span>Participe e faça parte desta árvore.</span></div>';
  const html = [
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Árvore de Natal do Tico</title><style>',
    '*{box-sizing:border-box}',
    'html,body{margin:0;padding:0;width:1080px;background:#06142d;color:#f7f4ea;font-family:Arial,Helvetica,sans-serif}',
    'body{overflow:hidden}',
    '.canvas{position:relative;width:1080px;min-height:1400px;padding:34px 48px 30px;overflow:hidden;background:radial-gradient(ellipse at 50% 46%,#233f68 0%,#10264a 48%,#06132c 100%)}',
    '.canvas:before,.canvas:after{content:"";position:absolute;inset:0;pointer-events:none;background-image:radial-gradient(circle,#fff 2px,transparent 3px),radial-gradient(circle,#d9e8ff 1.5px,transparent 2.5px);background-size:109px 131px,157px 173px;background-position:13px 29px,61px 77px;opacity:.42}',
    '.canvas:after{background-size:211px 197px,281px 257px;background-position:101px 43px,33px 121px;opacity:.22}',
    '.content{position:relative;z-index:1}',
    '.eyebrow{text-align:center;color:#ffdf76;font-size:19px;font-weight:800;letter-spacing:3px;text-transform:uppercase;text-shadow:0 2px 12px rgba(255,210,92,.35)}',
    'h1{margin:8px 0 6px;text-align:center;color:#ffdc70;font-family:Georgia,serif;font-size:66px;line-height:1.06;letter-spacing:1px;text-shadow:0 4px 18px rgba(0,0,0,.5)}',
    '.group-name{text-align:center;color:#fff;font-size:27px;font-weight:800;letter-spacing:.5px;text-shadow:0 3px 10px rgba(0,0,0,.45)}',
    '.divider{width:170px;height:2px;margin:15px auto 15px;background:linear-gradient(90deg,transparent,#f4ca65,transparent)}',
    '.stats{display:flex;justify-content:center;gap:16px;margin:0 auto 2px}',
    '.stat{min-width:480px;padding:10px 28px;border:2px solid #e8b84e;border-radius:999px;background:linear-gradient(100deg,#7f1729,#a42a35 50%,#781a2d);text-align:center;box-shadow:0 9px 22px rgba(0,0,0,.28)}',
    '.stat strong{display:block;color:#fff1be;font-size:28px;line-height:1.1}',
    '.stat span{display:block;margin-top:3px;color:#fff0dd;font-size:13px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase}',
    '.tree-stage{position:relative;width:100%;height:940px;margin-top:4px}',
    '.tree-canopy{position:absolute;z-index:1;left:50%;top:54px;transform:translateX(-50%);width:830px;height:850px;background:linear-gradient(115deg,#1a7848 0%,#268d4d 38%,#0d5639 100%);clip-path:polygon(50% 0,56% 9%,53% 9%,64% 22%,59% 22%,72% 37%,66% 37%,80% 52%,73% 52%,91% 70%,84% 70%,100% 88%,0 88%,16% 70%,9% 70%,27% 52%,20% 52%,34% 37%,28% 37%,41% 22%,36% 22%,47% 9%,44% 9%);filter:drop-shadow(0 20px 22px rgba(0,0,0,.3))}',
    '.tree-canopy:after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(165deg,transparent 0 68px,rgba(207,241,192,.14) 69px 72px,transparent 73px 121px),linear-gradient(90deg,rgba(255,255,255,.09),transparent 38%,rgba(0,0,0,.13))}',
    '.tree-star{position:absolute;z-index:5;top:-3px;left:50%;transform:translateX(-50%);font-size:94px;line-height:1;color:#ffdf75;-webkit-text-stroke:2px #d69b28;text-shadow:0 0 18px #ffe48b,0 0 44px rgba(255,218,119,.8)}',
    '.tree-trunk{position:absolute;z-index:2;top:820px;left:50%;transform:translateX(-50%);width:110px;height:115px;border-radius:10px 10px 18px 18px;background:linear-gradient(90deg,#60331e,#b7773e 48%,#60331e);box-shadow:inset 12px 0 rgba(255,255,255,.1),0 12px 24px rgba(0,0,0,.28)}',
    '.tree-row{position:absolute;z-index:4;top:var(--row-top);left:50%;transform:translateX(-50%);display:flex;justify-content:center;align-items:flex-start;gap:4px;margin:0 auto}',
    '.tree-row-first{padding-top:0}',
    '.participant{display:flex;flex:1 1 0;min-width:0;max-width:108px;flex-direction:column;align-items:center;gap:4px}',
    '.ornament{position:relative;width:78px;height:78px;display:flex;flex:0 0 78px;align-items:center;justify-content:center;border-radius:50%;padding:4px;background:linear-gradient(140deg,#fff0b0,#d09a32 48%,#ffdf82);box-shadow:0 5px 12px rgba(0,0,0,.38),inset 0 0 0 2px rgba(255,255,255,.6)}',
    '.ornament:before{content:"";position:absolute;top:-7px;left:50%;transform:translateX(-50%);width:17px;height:9px;border-radius:5px 5px 0 0;background:#e9c66b;box-shadow:0 1px 2px rgba(0,0,0,.3)}',
    '.ornament-shine{position:absolute;z-index:2;top:12px;left:16px;width:17px;height:8px;border-radius:50%;transform:rotate(-35deg);background:rgba(255,255,255,.5)}',
    '.avatar{position:relative;z-index:1;width:70px;height:70px;border-radius:50%;object-fit:cover;border:2px solid rgba(255,255,255,.82);background:#214d3b}',
    '.avatar-placeholder{display:flex;align-items:center;justify-content:center;color:#fff2c8;font-size:21px;font-weight:800;background:linear-gradient(145deg,#366b51,#153d32)}',
    '.participant-name{display:block;max-width:108px;padding:3px 7px;border-radius:999px;background:rgba(5,22,43,.88);color:#fff5d9;font-size:11px;font-weight:800;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border:1px solid rgba(255,221,137,.7);box-shadow:0 2px 6px rgba(0,0,0,.3)}',
    '.empty-tree-message{position:absolute;z-index:4;top:385px;left:50%;transform:translateX(-50%);width:650px;color:#ffdf98;font-family:Georgia,serif;font-size:32px;line-height:1.45;text-align:center;text-shadow:0 3px 15px rgba(0,0,0,.4)}',
    '.empty-tree-message span{color:#fff;font-family:Arial,Helvetica,sans-serif;font-size:20px}',
    '.more-participants{position:absolute;z-index:6;bottom:4px;left:0;width:100%;margin:0;color:#fff1b9;font-size:18px;font-weight:800;text-align:center;letter-spacing:.4px;text-shadow:0 2px 8px #07172c}',
    '.gifts{position:absolute;z-index:4;left:0;bottom:4px;width:100%;display:flex;justify-content:center;align-items:center;gap:27px;margin:0;font-size:63px;text-shadow:0 8px 12px rgba(0,0,0,.35)}',
    '.footer{padding:18px 24px;border:2px solid #e1b34f;border-radius:22px;background:linear-gradient(110deg,#10213c,#1b2e4d);color:#f7eacb;font-size:17px;line-height:1.45;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.32)}',
    '.footer strong{color:#ffda69;font-size:28px;letter-spacing:.5px}',
    '.snowflake{position:absolute;z-index:1;color:rgba(255,255,255,.65);font-size:30px;text-shadow:0 0 10px rgba(255,255,255,.65)}',
    '.snow-1{top:265px;left:68px}.snow-2{top:540px;right:72px}.snow-3{top:940px;left:93px}.snow-4{top:1090px;right:95px}',
    '.moon{position:absolute;z-index:1;top:70px;right:92px;width:110px;height:110px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fffbdc,#f3e8b2 70%);box-shadow:0 0 42px rgba(255,239,185,.32)}',
    '.moon:after{content:"";position:absolute;inset:18px;border-radius:50%;background:radial-gradient(circle at 70% 28%,rgba(194,183,142,.26) 0 8px,transparent 9px),radial-gradient(circle at 32% 68%,rgba(194,183,142,.22) 0 11px,transparent 12px)}',
    '.pine{position:absolute;z-index:1;bottom:220px;width:110px;height:230px;background:#071c36;opacity:.8;clip-path:polygon(50% 0,62% 23%,57% 23%,73% 45%,65% 45%,84% 68%,72% 68%,100% 88%,0 88%,28% 68%,16% 68%,35% 45%,27% 45%,43% 23%,38% 23%)}',
    '.pine-left{left:0}.pine-right{right:0;transform:scale(.82);transform-origin:bottom right}',
    '.garlands{position:absolute;z-index:3;top:100px;left:50%;transform:translateX(-50%);width:820px;height:760px;overflow:visible;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))}',
    '.snow-ground{position:absolute;z-index:2;left:-48px;bottom:-20px;width:calc(100% + 96px);height:116px;border-radius:50% 50% 0 0 / 28% 28% 0 0;background:linear-gradient(180deg,#fff 0%,#edf5ff 74%,#dce9f8 100%);box-shadow:0 -7px 25px rgba(255,255,255,.16)}',
    '</style></head><body><main class="canvas">',
    '<div class="moon"></div><div class="pine pine-left"></div><div class="pine pine-right"></div>',
    '<span class="snowflake snow-1">❄</span><span class="snowflake snow-2">✧</span>',
    '<span class="snowflake snow-3">❄</span><span class="snowflake snow-4">✧</span>',
    '<div class="content">',
    '<div class="eyebrow">✦ NATAL DO TICO ✦</div>',
    '<h1>Árvore de Natal</h1>',
    '<div class="group-name">' + grupoHtml + '</div>',
    '<div class="divider"></div>',
    '<div class="stats"><div class="stat"><strong>' + textoPessoas + '</strong><span>Fazendo esta árvore crescer</span></div></div>',
    '<section class="tree-stage" aria-label="Árvore de Natal colectiva">',
    '<div class="tree-canopy"></div><div class="tree-trunk"></div><div class="tree-star">★</div>',
    '<svg class="garlands" viewBox="0 0 820 760" aria-hidden="true">',
    '<path d="M110 150 C260 270 560 270 710 150" fill="none" stroke="#d62f42" stroke-width="13" stroke-linecap="round"/>',
    '<path d="M78 315 C270 445 550 445 742 315" fill="none" stroke="#f1c45b" stroke-width="12" stroke-linecap="round"/>',
    '<path d="M42 505 C250 635 570 635 778 505" fill="none" stroke="#d62f42" stroke-width="13" stroke-linecap="round"/>',
    '<path d="M170 670 C320 740 500 740 650 670" fill="none" stroke="#f1c45b" stroke-width="10" stroke-linecap="round"/>',
    '<g stroke="#fff3c4" stroke-width="2">',
    '<circle cx="155" cy="188" r="9" fill="#ff5860"/><circle cx="230" cy="225" r="8" fill="#ffd34f"/><circle cx="310" cy="249" r="8" fill="#38d99b"/><circle cx="405" cy="260" r="9" fill="#4a9dff"/><circle cx="505" cy="248" r="8" fill="#ffd34f"/><circle cx="590" cy="218" r="8" fill="#38d99b"/><circle cx="665" cy="180" r="9" fill="#ff5860"/>',
    '<circle cx="130" cy="352" r="8" fill="#4a9dff"/><circle cx="215" cy="395" r="9" fill="#ff5860"/><circle cx="310" cy="425" r="8" fill="#ffd34f"/><circle cx="410" cy="435" r="9" fill="#38d99b"/><circle cx="510" cy="422" r="8" fill="#4a9dff"/><circle cx="605" cy="392" r="9" fill="#ffd34f"/><circle cx="690" cy="350" r="8" fill="#ff5860"/>',
    '<circle cx="100" cy="535" r="9" fill="#38d99b"/><circle cx="205" cy="585" r="8" fill="#ffd34f"/><circle cx="315" cy="615" r="9" fill="#4a9dff"/><circle cx="410" cy="625" r="8" fill="#ff5860"/><circle cx="520" cy="610" r="9" fill="#38d99b"/><circle cx="625" cy="580" r="8" fill="#ffd34f"/><circle cx="720" cy="535" r="9" fill="#4a9dff"/>',
    '</g></svg>',
    '<div class="snow-ground"></div>',
    conteudoArvore,
    textoRestantes,
    '<div class="gifts"><span>⛄</span><span>🎁</span><span>🎁</span><span>🎁</span></div>',
    '</section>',
    '<footer class="footer"><strong>✨ A ÁRVORE ACENDEU! FELIZ NATAL! ✨</strong><br>Uma árvore feita por todos nós. Obrigado por fazeres parte desta festa! ❤️</footer>',
    '</div></main></body></html>',
  ].join('');

  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    throw new RangeError('A imagem da árvore excedeu o limite de HTML permitido pelo renderizador.');
  }
  return html;
}

const MAX_CACHE_ARVORES = 100;

function criarAssinaturaArvore(dados = {}) {
  const participantes = Array.isArray(dados.participantes) ? dados.participantes : [];
  const identidades = participantes.map((participante, indice) =>
    String(
      participante?.idWhatsApp ||
      participante?.id ||
      participante?.identidades?.[0] ||
      participante?.nome ||
      'participante-' + indice
    )
  );
  return JSON.stringify({
    participantes: identidades,
    totalEnfeites: Number(dados.totalEnfeites ?? dados.evento?.totalEnfeites) || identidades.length,
  });
}

function criarPayloadImagem(buffer, opcoes = {}) {
  const payload = { image: buffer, mimetype: 'image/png' };
  if (typeof opcoes.caption === 'string' && opcoes.caption.trim()) payload.caption = opcoes.caption;
  if (Array.isArray(opcoes.mentions)) {
    payload.mentions = [...new Set(opcoes.mentions.filter(item => typeof item === 'string' && item.trim()))];
  }
  return payload;
}

function createNatalRenderer({
  render = renderHtmlToImage,
  sendBuffer = enviarBufferPeloSocket,
  maxCache = MAX_CACHE_ARVORES,
} = {}) {
  if (typeof render !== 'function') throw new TypeError('O renderizador de Natal precisa de uma função render.');
  if (typeof sendBuffer !== 'function') throw new TypeError('O renderizador de Natal precisa de uma função de envio de imagem pronta.');

  const cacheArvores = new Map();
  const renderizacoesEmCurso = new Map();

  function guardarCache(jid, assinatura, buffer) {
    cacheArvores.delete(jid);
    cacheArvores.set(jid, { assinatura, buffer });
    while (cacheArvores.size > Math.max(1, Number(maxCache) || MAX_CACHE_ARVORES)) {
      const primeiraChave = cacheArvores.keys().next().value;
      if (!primeiraChave) break;
      cacheArvores.delete(primeiraChave);
    }
  }

  function limparCache() {
    cacheArvores.clear();
    renderizacoesEmCurso.clear();
  }

  async function renderizarArvore(dados = {}, renderOptions = {}) {
    const html = gerarArvoreHtml(dados);
    return render(html, { ...OPCOES_RENDER, ...renderOptions });
  }

  async function obterImagemArvore(jid, dados, opcoes = {}) {
    const assinatura = criarAssinaturaArvore(dados);
    const cache = cacheArvores.get(jid);
    if (cache?.assinatura === assinatura && Buffer.isBuffer(cache.buffer)) {
      // Mantém a entrada mais recentemente usada no fim do Map (LRU).
      cacheArvores.delete(jid);
      cacheArvores.set(jid, cache);
      return { buffer: cache.buffer, reutilizada: true };
    }

    const chaveRender = String(jid) + ':' + assinatura;
    let tarefa = renderizacoesEmCurso.get(chaveRender);
    if (!tarefa) {
      tarefa = (async () => {
        let dadosRender = dados;
        if (typeof opcoes.resolverParticipantes === 'function') {
          const dadosAdicionais = await opcoes.resolverParticipantes();
          if (dadosAdicionais && typeof dadosAdicionais === 'object') {
            dadosRender = { ...dados, ...dadosAdicionais };
          }
        }

        const html = gerarArvoreHtml(dadosRender);
        const buffer = await render(html, {
          ...OPCOES_RENDER,
          ...(opcoes.renderOptions || {}),
        });
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          throw new TypeError('O renderizador de Natal não devolveu uma imagem válida.');
        }
        guardarCache(jid, assinatura, buffer);
        return buffer;
      })();
      renderizacoesEmCurso.set(chaveRender, tarefa);
    }

    try {
      return { buffer: await tarefa, reutilizada: false };
    } finally {
      if (renderizacoesEmCurso.get(chaveRender) === tarefa) {
        renderizacoesEmCurso.delete(chaveRender);
      }
    }
  }

  async function enviarArvore(sock, jid, dados = {}, opcoes = {}) {
    if (!sock || typeof sock.sendMessage !== 'function') {
      throw new TypeError('Socket inválido para enviar a árvore de Natal.');
    }
    if (typeof jid !== 'string' || !jid.trim()) {
      throw new TypeError('O destino da árvore de Natal é inválido.');
    }

    const { renderOptions = {}, resolverParticipantes, ...messageOptions } = opcoes || {};
    const imagem = await obterImagemArvore(jid, dados, {
      renderOptions,
      resolverParticipantes,
    });

    const payload = criarPayloadImagem(imagem.buffer, messageOptions);
    const sendOptions = { ...(messageOptions.sendOptions || {}) };
    if (messageOptions.quoted) sendOptions.quoted = messageOptions.quoted;

    return sendBuffer(
      sock,
      jid,
      payload,
      Object.keys(sendOptions).length ? sendOptions : undefined,
    );
  }

  return {
    gerarArvoreHtml,
    renderizarArvore,
    enviarArvore,
    limparCache,
  };
}

const renderer = createNatalRenderer();

module.exports = {
  LARGURA_ARVORE,
  ALTURA_MAXIMA_ARVORE,
  MAX_PARTICIPANTES_VISIVEIS,
  MAX_FOTO_BYTES,
  MAX_TOTAL_FOTOS_BYTES,
  MAX_CACHE_ARVORES,
  OPCOES_RENDER,
  escaparHtml,
  detectarMimeFoto,
  prepararParticipantes,
  gerarArvoreHtml,
  criarAssinaturaArvore,
  criarPayloadImagem,
  createNatalRenderer,
  renderizarArvore: renderer.renderizarArvore,
  enviarArvore: renderer.enviarArvore,
};
