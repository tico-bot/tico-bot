'use strict';

const {
  NOMES_MENINO,
  NOMES_MENINA,
  PERSONALIDADES,
  ATRIBUTOS_FILHO,
  REGRAS_FAMILIA,
} = require('./config');
const { limitarAtributo } = require('./estado-filho');

function obterAleatorio(random) {
  const valor = Number(random());
  if (!Number.isFinite(valor) || valor < 0 || valor >= 1) {
    throw new RangeError('O gerador aleatório precisa devolver um valor entre 0 e 1.');
  }
  return valor;
}

function sortearItem(lista, random) {
  if (!Array.isArray(lista) || !lista.length) {
    throw new TypeError('A lista de adoção precisa conter elementos.');
  }
  return lista[Math.floor(obterAleatorio(random) * lista.length)];
}

function validarNomeAdocao(valor, maximo = REGRAS_FAMILIA.TAMANHO_MAXIMO_NOME) {
  const nome = String(valor || '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!nome) return { valido: false, motivo: 'nome-obrigatorio' };
  if (nome.length > maximo) {
    return { valido: false, motivo: 'nome-muito-longo', maximo };
  }
  return { valido: true, nome };
}

function gerarDadosCriancaAdocao({ nome = '', random = Math.random } = {}) {
  const sexo = obterAleatorio(random) < 0.5 ? 'menino' : 'menina';
  const nomes = sexo === 'menino' ? NOMES_MENINO : NOMES_MENINA;
  const nomeLimpo = String(nome || '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const nomeFinal = nomeLimpo || sortearItem(nomes, random);
  const validacao = validarNomeAdocao(nomeFinal);
  if (!validacao.valido) {
    throw Object.assign(new Error(
      validacao.motivo === 'nome-muito-longo'
        ? 'O nome da criança pode ter no máximo ' + validacao.maximo + ' caracteres.'
        : 'Informe um nome válido para a criança.'
    ), { code: 'NOME_ADOCAO_INVALIDO', motivo: validacao.motivo });
  }

  return {
    nome: validacao.nome,
    sexo,
    personalidade: sortearItem(PERSONALIDADES, random),
  };
}

function criarDadosPessoaAdotada({ nome, id } = {}) {
  const validacao = validarNomeAdocao(nome);
  if (!validacao.valido) {
    throw Object.assign(new Error('Não foi possível obter um nome válido para a pessoa marcada.'), {
      code: 'PESSOA_ADOTADA_SEM_NOME',
    });
  }
  if (typeof id !== 'string' || !id.includes('@')) {
    throw Object.assign(new Error('A pessoa marcada precisa possuir uma identidade WhatsApp válida.'), {
      code: 'IDENTIDADE_ADOTADO_INVALIDA',
    });
  }

  return {
    nome: validacao.nome,
    sexo: 'pessoa',
    personalidade: 'integrante da família',
    adotadoUsuarioId: id,
  };
}

function selecionarConviteAdocao(pedidos, opcao = '', agora = new Date()) {
  const lista = Array.isArray(pedidos) ? pedidos : [];
  const instante = agora instanceof Date ? agora.getTime() : new Date(agora).getTime();
  if (!Number.isFinite(instante)) throw new TypeError('A data de seleção dos convites é inválida.');

  const ativos = lista.filter(pedido =>
    pedido?.expiresAt && new Date(pedido.expiresAt).getTime() > instante
  );

  if (opcao !== '' && opcao !== null && opcao !== undefined) {
    if (!/^[0-9]+$/u.test(String(opcao))) {
      return { pedido: null, ambiguo: ativos.length > 1, invalido: true, pedidos: ativos };
    }
    const indice = Number(opcao) - 1;
    if (indice >= 0 && indice < ativos.length) {
      return { pedido: ativos[indice], ambiguo: false };
    }
    return { pedido: null, ambiguo: ativos.length > 1, invalido: true, pedidos: ativos };
  }

  if (ativos.length === 1) return { pedido: ativos[0], ambiguo: false };
  if (ativos.length > 1) return { pedido: null, ambiguo: true, pedidos: ativos };
  if (lista.length === 1) return { pedido: lista[0], ambiguo: false };
  return { pedido: null, ambiguo: false, pedidos: [] };
}

function criarDocumentoFilhoAdotivo(pedido, agora = new Date()) {
  const instante = agora instanceof Date ? new Date(agora.getTime()) : new Date(agora);
  if (!Number.isFinite(instante.getTime())) throw new TypeError('A data de adoção precisa ser válida.');

  const atributos = Object.fromEntries(
    Object.entries(ATRIBUTOS_FILHO).map(([campo, regra]) => [
      campo,
      limitarAtributo(regra.inicial, regra.inicial),
    ])
  );

  return {
    jidA: pedido.solicitanteId,
    jidB: pedido.parceiroId,
    idGrupo: pedido.idGrupo,
    nome: pedido.nome,
    sexo: pedido.sexo,
    personalidade: pedido.personalidade,
    adotado: true,
    adotadoEm: instante,
    adocaoSolicitacaoId: pedido._id,
    ...(pedido.adotadoUsuarioId ? { adotadoUsuarioId: pedido.adotadoUsuarioId } : {}),
    ...atributos,
    doente: false,
    guardaAtual: null,
    ultimaTroca: instante,
    ultimaAtualizacaoAtributos: instante,
    nascidoEm: instante,
  };
}

module.exports = {
  obterAleatorio,
  sortearItem,
  validarNomeAdocao,
  gerarDadosCriancaAdocao,
  criarDadosPessoaAdotada,
  selecionarConviteAdocao,
  criarDocumentoFilhoAdotivo,
};
