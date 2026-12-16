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
  const orientacao = ({ heterossexual: 'Heterossexual', homossexual: 'Homossexual', bissexual: 'Bissexual', pansexual: 'Pansexual', assexual: 'Assexual', demissexual: 'Demissexual', queer: 'Queer', outro: 'Outro' })[perfil?.orientacaoSexual] || '';
  if (sexo) linhas.push('⚧️ Sexo: *' + sexo + '*');
  if (genero) linhas.push('🪪 Gênero: *' + genero + '*');
  if (orientacao && perfil?.faixaEtaria === '18+') linhas.push('💜 Orientação: *' + orientacao + '*');
  return linhas;
}
function perfilAtendePreferenciasPPP(autor, perfil) {
  if (!autor || !perfil || autor.faixaEtaria !== perfil.faixaEtaria) return false;
  const padrao = perfil.faixaEtaria === '13-17' ? { min: 13, max: 17 } : { min: 18, max: 100 };
  const minAutor = autor.idadeBuscaMin ?? padrao.min;
  const maxAutor = autor.idadeBuscaMax ?? padrao.max;
  const minAlvo = perfil.idadeBuscaMin ?? padrao.min;
  const maxAlvo = perfil.idadeBuscaMax ?? padrao.max;
  if (!Number.isInteger(perfil.idade) || !Number.isInteger(autor.idade)) return false;
  if (perfil.idade < minAutor || perfil.idade > maxAutor) return false;
  if (autor.idade < minAlvo || autor.idade > maxAlvo) return false;
  const prefAutor = autor.preferenciaGenero || 'todos';
  const prefAlvo = perfil.preferenciaGenero || 'todos';
  if (prefAutor !== 'todos' && perfil.genero !== prefAutor) return false;
  if (prefAlvo !== 'todos' && autor.genero !== prefAlvo) return false;
  return true;
}
function formatarPerfilPPP(perfil, prefixo = '!') {
  const nome = sanitizarTexto(perfil?.nome, 32) || 'Participante';
  const bio = sanitizarTexto(perfil?.bio, 160) || 'Ainda não escreveu uma apresentação.';
  const idade = Number.isInteger(perfil?.idade) && perfil.idade >= 13 && perfil.idade <= 100 ? perfil.idade + ' anos' : 'Não informada';
  const codigo = perfil?.codigo || 'N/D';
  const foto = perfil?.fotoTipo === 'custom' ? 'Foto personalizada'
    : perfil?.fotoTipo === 'none' ? 'Sem foto'
      : 'Foto de perfil do WhatsApp';
  return [
    '💘 *PPP TICO — PERFIL*',
    '',
    '👤 *' + nome + '*',
    'Idade declarada: *' + idade + '*',
    ...gerarLinhaDetalhesPPP(perfil),
    '🖼️ ' + foto,
    '🪪 Código: *' + codigo + '*',
    '',
    '📝 ' + bio,
    '',
    'Este perfil faz parte da rede PPP Tico e pode ter origem noutro grupo.',
    'Escolha no grupo onde o cartão foi apresentado:',
    '💘 *' + prefixo + 'pego ' + codigo + '*',
    '🤔 *' + prefixo + 'penso ' + codigo + '*',
    '⏭️ *' + prefixo + 'passo ' + codigo + '*',
    '',
    'As escolhas e confirmações são publicadas neste grupo.'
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
  perfilAtendePreferenciasPPP,
};
