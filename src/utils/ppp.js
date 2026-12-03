'use strict';

const crypto = require('node:crypto');

function obterFaixaEtaria(idade) {
  const valor = Number(idade);
  if (!Number.isInteger(valor) || valor < 13 || valor > 100) return null;
  return valor < 18 ? '13-17' : '18+';
}

function sanitizarTexto(valor, limite = 160) {
  return String(valor ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[*_~\x60]/g, '')
    .replace(/@/g, '＠')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limite);
}

function gerarCodigoPPP() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function gerarChaveMatch(grupoId, jidA, jidB) {
  const ordenados = [String(jidA), String(jidB)].sort();
  return String(grupoId) + ':' + ordenados[0] + ':' + ordenados[1];
}

function idsUnicos(...listas) {
  return [...new Set(listas.flat().filter(value =>
    typeof value === 'string' && value.includes('@')
  ))];
}

function temIdentificadorEmComum(identificadores, conjunto) {
  const validos = new Set(Array.isArray(identificadores) ? identificadores : []);
  const candidatos = Array.isArray(conjunto) ? conjunto : [...(conjunto || [])];
  return candidatos.some(value => validos.has(value));
}

function normalizarOpcao(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

function obterSexoPPP(valor) {
  const chave = normalizarOpcao(valor);
  const opcoes = {
    masculino: 'masculino',
    homem: 'masculino',
    feminino: 'feminino',
    mulher: 'feminino',
    intersexo: 'intersexo',
  };
  return opcoes[chave] || null;
}

function obterGeneroPPP(valor) {
  const chave = normalizarOpcao(valor);
  const opcoes = {
    homem: 'homem',
    masculino: 'homem',
    mulher: 'mulher',
    feminino: 'mulher',
    'nao-binario': 'nao-binario',
    nb: 'nao-binario',
    agenero: 'agenero',
    'sem-genero': 'agenero',
    outro: 'outro',
  };
  return opcoes[chave] || null;
}

function formatarSexoPPP(valor) {
  return ({
    masculino: 'Masculino',
    feminino: 'Feminino',
    intersexo: 'Intersexo',
  })[valor] || '';
}

function formatarGeneroPPP(valor, outro = '') {
  const rotulos = {
    homem: 'Homem',
    mulher: 'Mulher',
    'nao-binario': 'Não-binário',
    agenero: 'Agênero',
    outro: 'Outro' + (outro ? ': ' + sanitizarTexto(outro, 40) : ''),
  };
  return rotulos[valor] || '';
}

function gerarLinhaDetalhesPPP(perfil) {
  const linhas = [];
  const sexo = formatarSexoPPP(perfil?.sexo);
  const genero = formatarGeneroPPP(perfil?.genero, perfil?.generoOutro);
  if (sexo) linhas.push('⚧️ Sexo: *' + sexo + '*');
  if (genero) linhas.push('🧭 Gênero: *' + genero + '*');
  return linhas;
}

function formatarPerfilPPP(perfil, prefixo = '!') {
  const nome = sanitizarTexto(perfil?.nome, 32) || 'Participante';
  const bio = sanitizarTexto(perfil?.bio, 160) || 'Ainda não escreveu uma apresentação.';
  const idade = perfil?.faixaEtaria || obterFaixaEtaria(perfil?.idade) || 'Não informada';
  const codigo = perfil?.codigo || 'N/D';
  const foto = perfil?.fotoTipo === 'custom' ? 'Foto personalizada'
    : perfil?.fotoTipo === 'none' ? 'Sem foto'
      : 'Foto de perfil do WhatsApp';
  return [
    '💘 *PPP TICO — PERFIL*',
    '',
    '👤 *' + nome + '*',
    '🎂 Faixa etária: *' + idade + '*',
    ...gerarLinhaDetalhesPPP(perfil),
    '🖼️ ' + foto,
    '🪪 Código: *' + codigo + '*',
    '',
    '📝 ' + bio,
    '',
    'Escolha em particular:',
    '💚 *' + prefixo + 'pega ' + codigo + '*',
    '🤔 *' + prefixo + 'pensa ' + codigo + '*',
    '⏭️ *' + prefixo + 'passa ' + codigo + '*',
    '',
    'As suas escolhas não são publicadas no grupo.',
  ].join('\n');
}

module.exports = {
  obterFaixaEtaria,
  sanitizarTexto,
  gerarCodigoPPP,
  gerarChaveMatch,
  idsUnicos,
  temIdentificadorEmComum,
  normalizarOpcao,
  obterSexoPPP,
  obterGeneroPPP,
  formatarSexoPPP,
  formatarGeneroPPP,
  gerarLinhaDetalhesPPP,
  formatarPerfilPPP,
};
