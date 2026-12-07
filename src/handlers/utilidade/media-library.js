'use strict';

const fs = require('node:fs');
const path = require('node:path');

const UNKNOWN_ARTIST = 'Artista não identificado';
const UNKNOWN_GENRE = 'Gênero não identificado';

const GENRE_RULES = [
  ['Funk', /\bfunk\b|funk carioca|funk brasileiro/],
  ['Sertanejo', /\bsertanejo\b|\bmodao\b/],
  ['Pagode', /\bpagode\b/],
  ['Samba', /\bsamba\b/],
  ['MPB', /\bmpb\b|musica popular brasileira/],
  ['Rap / Hip-hop', /\brap\b|hip[\s-]?hop/],
  ['Trap', /\btrap\b|\btrapbr\b/],
  ['Phonk', /\bphonk\b/],
  ['Forró / Piseiro', /\bforro\b|\bvaquejada\b|\bpiseiro\b|\bpisadinha\b/],
  ['Rock', /\brock\b|\bpost[ -]?punk\b|\bpop[ -]?punk\b/],
  ['Metal', /\bmetal\b|\bheavy metal\b/],
  ['Indie / Alternativo', /\bindie\b|\balternative\b|\balternativo\b/],
  ['Pop', /\bpop\b/],
  ['R&B / Soul', /\br\s*&\s*b\b|\brnb\b|\bsoul\b/],
  ['Reggae', /\breggae\b/],
  ['Eletrônica', /\bedm\b|\belectronic\b|\beletronica\b|\bhouse\b|\btechno\b|\btrance\b|\bdance music\b/],
  ['Gospel', /\bgospel\b|\bworship\b/],
  ['Jazz', /\bjazz\b/],
  ['Blues', /\bblues\b/],
  ['Clássica', /\bclassical\b|\bmusica classica\b/],
  ['Country', /\bcountry\b/],
];

const NON_ARTIST_CHANNELS = [
  'gr6 explode', 'warner music', 'universal music', 'sony music',
  'vevo', 'disney music', 'kondzilla', '30praum', 'spc oficial',
  'freestyle sounds', 'record label', 'official channel',
];

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalize(value) {
  return cleanText(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function safeSegment(value, fallback) {
  let segment = cleanText(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!segment) segment = fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(segment)) {
    segment = '_' + segment;
  }
  return segment.slice(0, 100).replace(/[. ]+$/g, '') || fallback;
}

function cleanArtistName(value) {
  return cleanText(value)
    .replace(/^\d{1,3}\s*[.)-]\s*/, '')
    .replace(/\s*\[(?:use fones|official|audio|video|lyrics?)[^\]]*\].*$/i, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
    .replace(/\s*\((?:official|topic|vevo)[^)]*\)\s*$/i, '')
    .trim();
}

function cleanTrackTitle(value) {
  return cleanText(value)
    .replace(/^\s*\((?:audio|video|lyrics?|visualizer|clipe)[^)]*\)\s*/i, '')
    .replace(/^\d{1,3}\s*[.)-]\s*/, '')
    .replace(/\s*\[(?:use fones|official audio|official video)[^\]]*\]\s*$/i, '')
    .trim() || 'Faixa sem título';
}

function compact(value) {
  return normalize(value).replace(/[^a-z0-9]/g, '');
}

function parseArtistFromTitle(title, uploader) {
  const parts = cleanText(title).split(/\s+(?:-|–|—|\|)\s+/).map(cleanText).filter(Boolean);
  if (parts.length < 2) return '';
  const uploaderKey = compact(uploader);
  if (uploaderKey && !NON_ARTIST_CHANNELS.some(name => normalize(uploader).includes(name))) {
    const matchingPart = parts.find(part => {
      const partKey = compact(part);
      return partKey.includes(uploaderKey) || uploaderKey.includes(partKey);
    });
    if (matchingPart && matchingPart.length >= 2) return cleanArtistName(matchingPart);
  }
  const last = cleanArtistName(parts[parts.length - 1]);
  if (/^(?:mc|dj)\s+/i.test(last)) return last;
  if (/^["'“].+["'”]$/.test(parts[0]) && parts.length >= 2) {
    return cleanArtistName(parts[1]);
  }
  const first = cleanArtistName(parts[0].replace(/^\[[^\]]+\]\s*/, ''));
  if (!first || first.length < 2 || first.length > 100) return '';
  if (/^(official audio|official video|lyrics?|videoclipe|audio|video|clipe)$/i.test(first)) return '';
  return first;
}

function titleWithoutArtist(title, artist) {
  const parts = cleanText(title).split(/\s+(?:-|–|—|\|)\s+/).map(cleanText).filter(Boolean);
  if (parts.length < 2 || !artist) return cleanText(title);
  const artistKey = compact(artist);
  const artistIndex = parts.findIndex(part => {
    const partKey = compact(part);
    return partKey === artistKey || partKey.includes(artistKey) || artistKey.includes(partKey);
  });
  if (artistIndex < 0 || parts.length < 2) return cleanText(title);
  return parts.filter((part, index) => index !== artistIndex).join(' - ') || cleanText(title);
}

function classifyRecord(record) {
  const meta = record.meta || {};
  const sourceTitle = cleanText(meta.title || record.title || record.query) || 'Faixa sem título';
  const uploader = cleanText(meta.uploader || meta.channel || meta.creator);
  let artist = cleanText(meta.artist || meta.album_artist);
  let artistSource = artist ? 'metadado do artista' : '';
  if (!artist && Array.isArray(meta.artists)) {
    artist = cleanText(meta.artists.find(Boolean));
    if (artist) artistSource = 'lista de artistas';
  }
  if (!artist) {
    artist = parseArtistFromTitle(sourceTitle, uploader);
    if (artist) artistSource = 'título da faixa';
  }
  if (!artist && uploader &&
      !NON_ARTIST_CHANNELS.some(name => normalize(uploader).includes(name))) {
    artist = uploader;
    artistSource = 'canal/uploader (não confirmado como artista)';
  }
  if (!artist) artist = UNKNOWN_ARTIST;
  const title = cleanTrackTitle(
    artist === UNKNOWN_ARTIST ? sourceTitle : titleWithoutArtist(sourceTitle, artist)
  );

  const identityTerms = [sourceTitle, artist, uploader, meta.album]
    .map(normalize).filter(value => value.length >= 4);
  const identityWords = [...new Set([artist, uploader]
    .map(normalize).join(' ').split(/\s+/).filter(word => word.length >= 3))];
  const escapePattern = value => value.replace(/[.*+?^{}()|[\]\\]/g, '\\$&');
  const cleanTag = value => {
    let normalized = normalize(value);
    for (const identity of identityTerms) {
      normalized = normalized.replace(new RegExp(escapePattern(identity), 'g'), ' ');
    }
    for (const word of identityWords) {
      normalized = normalized.replace(new RegExp('\\b' + escapePattern(word) + '\\b', 'g'), ' ');
    }
    return normalized;
  };
  const explicitGenres = [
    cleanText(meta.genre),
    ...(Array.isArray(meta.genres) ? meta.genres : []),
  ].map(normalize).filter(Boolean);
  const tagGenres = [
    ...(Array.isArray(meta.tags) ? meta.tags : []),
    ...(Array.isArray(meta.categories) ? meta.categories : []),
  ].map(cleanTag).filter(Boolean);
  const genreInput = [...explicitGenres, ...tagGenres].join(' ');
  const genres = GENRE_RULES
    .filter(([, pattern]) => pattern.test(genreInput))
    .map(([name]) => name);

  return {
    cacheKey: record.cacheKey,
    title,
    sourceTitle,
    query: cleanText(record.query),
    artist,
    artistSource: artistSource || 'não identificado',
    uploader,
    album: cleanText(meta.album),
    genres: genres.length ? genres : [UNKNOWN_GENRE],
    genreSource: genres.length ? 'gênero/tags da origem' : 'não identificado',
    duration: Number.isFinite(Number(meta.duration)) ? Number(meta.duration) : 0,
    sourceUrl: cleanText(meta.webpage_url),
    uploadDate: cleanText(meta.upload_date),
    aliases: Array.isArray(record.aliases) ? record.aliases : [],
    audioBytes: Number(record.audioBytes) || 0,
    createdAt: Number(record.createdAt) || 0,
    lastUsedAt: Number(record.lastUsedAt) || 0,
    links: [],
  };
}

async function pruneEmptyDirectories(directory, keepRoot = true) {
  let entries = [];
  try {
    entries = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await pruneEmptyDirectories(path.join(directory, entry.name), false);
    }
  }
  if (keepRoot) return;
  try {
    if ((await fs.promises.readdir(directory)).length === 0) {
      await fs.promises.rmdir(directory);
    }
  } catch {}
}

function createMediaLibrary({ root, enabled = true } = {}) {
  if (!root) throw new TypeError('Informe a pasta da biblioteca musical.');
  const paths = {
    root,
    artists: path.join(root, 'Por Artista'),
    genres: path.join(root, 'Por Gênero'),
    catalog: path.join(root, 'Catálogo'),
    index: path.join(root, 'library-index.json'),
    json: path.join(root, 'Catálogo', 'catalogo.json'),
    csv: path.join(root, 'Catálogo', 'catalogo.csv'),
    readme: path.join(root, 'LEIA-ME.txt'),
  };

  async function ensureDirectories() {
    if (!enabled) return;
    await Promise.all([
      paths.artists, paths.genres, paths.catalog,
    ].map(directory => fs.promises.mkdir(directory, { recursive: true })));
  }

  async function readIndex() {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(paths.index, 'utf8'));
      if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') return parsed;
    } catch {}
    return { version: 1, entries: {} };
  }

  async function atomicWrite(filePath, content) {
    const temp = filePath + '.' + process.pid + '.' + Math.random().toString(16).slice(2) + '.tmp';
    try {
      await fs.promises.writeFile(temp, content, 'utf8');
      await fs.promises.rename(temp, filePath);
    } catch (error) {
      try { await fs.promises.unlink(temp); } catch {}
      throw error;
    }
  }

  async function isSameFile(first, second) {
    try {
      const [a, b] = await Promise.all([fs.promises.stat(first), fs.promises.stat(second)]);
      return a.dev === b.dev && a.ino === b.ino;
    } catch {
      return false;
    }
  }

  async function removeManagedLinks(entry) {
    const base = path.resolve(root) + path.sep;
    for (const linkPath of entry && Array.isArray(entry.links) ? entry.links : []) {
      const resolved = path.resolve(linkPath);
      if (!resolved.startsWith(base)) continue;
      try {
        await fs.promises.unlink(resolved);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  async function makeHardLink(source, destination, isManaged) {
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    try {
      if (await isSameFile(source, destination)) return destination;
      await fs.promises.access(destination);
      if (isManaged) {
        await fs.promises.unlink(destination);
      } else {
        const extension = path.extname(destination);
        destination = destination.slice(0, -extension.length) + ' [' + path.basename(source, '.mp3').slice(0, 16) + ']' + extension;
        if (await isSameFile(source, destination)) return destination;
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EACCES') throw error;
    }
    await fs.promises.link(source, destination);
    return destination;
  }

  function buildLinkPaths(entry) {
    const artistFolder = safeSegment(entry.artist, UNKNOWN_ARTIST);
    const titleFile = safeSegment(entry.title, 'Faixa');
    const keySuffix = entry.cacheKey.slice(0, 12);
    const artistPath = path.join(paths.artists, artistFolder, titleFile + ' [' + keySuffix + '].mp3');
    const genrePaths = entry.genres.map(genre => {
      const genreFolder = safeSegment(genre, UNKNOWN_GENRE);
      const label = safeSegment(entry.artist, UNKNOWN_ARTIST) + ' - ' + titleFile;
      return path.join(paths.genres, genreFolder, label + ' [' + keySuffix + '].mp3');
    });
    return [...new Set([artistPath, ...genrePaths])];
  }

  function toCsv(entries) {
    const columns = [
      'Título', 'Título original', 'Artista', 'Origem do artista', 'Gênero(s)',
      'Origem do gênero', 'Canal/uploader', 'Álbum', 'Duração (segundos)',
      'Tamanho (bytes)', 'Consulta original', 'URL de origem', 'Cache key',
    ];
    const quote = value => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
    const rows = [columns.map(quote).join(';')];
    for (const entry of entries) {
      rows.push([
        entry.title, entry.sourceTitle, entry.artist, entry.artistSource,
        entry.genres.join(', '), entry.genreSource, entry.uploader, entry.album,
        entry.duration, entry.audioBytes, entry.query, entry.sourceUrl, entry.cacheKey,
      ].map(quote).join(';'));
    }
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }

  async function writeCatalog(index) {
    const entries = Object.values(index.entries)
      .sort((a, b) => a.artist.localeCompare(b.artist, 'pt-BR') || a.title.localeCompare(b.title, 'pt-BR'));
    await atomicWrite(paths.index, JSON.stringify(index, null, 2));
    await atomicWrite(paths.json, JSON.stringify({
      version: 1,
      generatedAt: new Date().toISOString(),
      total: entries.length,
      entries,
    }, null, 2));
    await atomicWrite(paths.csv, toCsv(entries));
    const readme = [
      'BIBLIOTECA MUSICAL DO TICO',
      '',
      'Por Artista: atalhos físicos (hard links) organizados pelo artista/canal identificado.',
      'Por Gênero: uma faixa pode aparecer em mais de um gênero quando as tags indicarem isso.',
      'Catálogo: planilha CSV e arquivo JSON com os metadados das faixas.',
      '',
      'Os MP3 desta biblioteca compartilham os mesmos dados dos arquivos em Cache\\Audio; não são cópias independentes.',
      'Não mova nem renomeie manualmente os arquivos desta biblioteca. O Tico atualiza estas pastas e remove entradas quando o cache expira.',
      'Classificações sem informação suficiente ficam como não identificadas; o canal/uploader não é tratado automaticamente como artista confirmado.',
      '',
    ].join('\r\n');
    await atomicWrite(paths.readme, readme);
  }

  async function upsert(record, audioPath) {
    if (!enabled || !record || !/^[a-f0-9]{64}$/.test(record.cacheKey || '')) return null;
    await ensureDirectories();
    const index = await readIndex();
    const previous = index.entries[record.cacheKey];
    const entry = classifyRecord(record);
    const wantedPaths = buildLinkPaths(entry);
    const createdPaths = [];
    for (const destination of wantedPaths) {
      const actual = await makeHardLink(
        audioPath,
        destination,
        Boolean(previous && previous.links && previous.links.includes(destination))
      );
      createdPaths.push(actual);
    }
    const keep = new Set(createdPaths);
    const obsolete = (previous && previous.links ? previous.links : []).filter(item => !keep.has(item));
    await removeManagedLinks({ links: obsolete }, audioPath);
    await pruneEmptyDirectories(paths.artists);
    await pruneEmptyDirectories(paths.genres);
    entry.links = createdPaths;
    index.entries[record.cacheKey] = entry;
    await writeCatalog(index);
    return entry;
  }

  async function remove(cacheKey, audioPath) {
    if (!enabled) return false;
    const index = await readIndex();
    const entry = index.entries[cacheKey];
    if (!entry) return false;
    await removeManagedLinks(entry, audioPath);
    await pruneEmptyDirectories(paths.artists);
    await pruneEmptyDirectories(paths.genres);
    delete index.entries[cacheKey];
    await writeCatalog(index);
    return true;
  }

  async function rebuild(records) {
    if (!enabled) return { total: 0, artists: 0, genres: 0 };
    await ensureDirectories();
    const index = await readIndex();
    const available = new Set();
    for (const item of records) {
      if (!item || !/^[a-f0-9]{64}$/.test(item.record?.cacheKey || '')) continue;
      available.add(item.record.cacheKey);
      await upsert(item.record, item.audioPath);
    }
    const latest = await readIndex();
    for (const key of Object.keys(latest.entries)) {
      if (!available.has(key)) await remove(key);
    }
    await pruneEmptyDirectories(paths.artists);
    await pruneEmptyDirectories(paths.genres);
    return stats();
  }

  async function stats() {
    const index = await readIndex();
    const entries = Object.values(index.entries);
    return {
      total: entries.length,
      artists: new Set(entries.map(entry => entry.artist)).size,
      genres: new Set(entries.flatMap(entry => entry.genres)).size,
      unidentifiedArtists: entries.filter(entry => entry.artist === UNKNOWN_ARTIST).length,
      unidentifiedGenres: entries.filter(entry => entry.genres.includes(UNKNOWN_GENRE)).length,
    };
  }

  return {
    enabled,
    paths,
    upsert,
    remove,
    rebuild,
    stats,
  };
}

module.exports = {
  UNKNOWN_ARTIST,
  UNKNOWN_GENRE,
  classifyRecord,
  createMediaLibrary,
};

\n