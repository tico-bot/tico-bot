'use strict';

function normalizarNomeFilho(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleLowerCase('pt-BR');
}

function formatarNomeFilhoParaSelecao(filho) {
  const nome = String(filho?.nome || '').trim();
  const sexo = filho?.sexo === 'menina'
    ? 'menina'
    : filho?.sexo === 'menino'
      ? 'menino'
      : 'pessoa';
  const origem = filho?.adotado ? 'adoptivo' : 'biológico';
  const dataBase = filho?.adotadoEm || filho?.nascidoEm || filho?.createdAt;
  const data = dataBase && Number.isFinite(new Date(dataBase).getTime())
    ? new Date(dataBase).toISOString().slice(0, 10)
    : 'sem-data';
  const id = 'ref-' + String(filho?._id || 'sem-id').slice(-6).toLocaleLowerCase('pt-BR');

  return nome + ' (' + origem + ', ' + sexo + ', ' + data + ', ' + id + ')';
}

function selecionarFilhoPorNome(filhos, nome) {
  const lista = Array.isArray(filhos) ? filhos : [];
  const nomeNormalizado = normalizarNomeFilho(nome);
  if (!nomeNormalizado) return { status: 'nome_obrigatorio' };

  const correspondentes = lista.filter(
    filho => normalizarNomeFilho(filho?.nome) === nomeNormalizado
  );
  if (correspondentes.length === 1) {
    return { status: 'encontrado', filho: correspondentes[0] };
  }

  if (correspondentes.length > 1) {
    const selecaoDetalhada = correspondentes.filter(
      filho => normalizarNomeFilho(formatarNomeFilhoParaSelecao(filho)) === nomeNormalizado
    );
    if (selecaoDetalhada.length === 1) {
      return { status: 'encontrado', filho: selecaoDetalhada[0] };
    }
    return {
      status: 'nome_ambiguo',
      filhos: correspondentes.map(filho => ({
        ...filho,
        nomeParaSelecao: formatarNomeFilhoParaSelecao(filho),
      })),
    };
  }

  const selecaoDetalhada = lista.filter(
    filho => normalizarNomeFilho(formatarNomeFilhoParaSelecao(filho)) === nomeNormalizado
  );
  if (selecaoDetalhada.length === 1) {
    return { status: 'encontrado', filho: selecaoDetalhada[0] };
  }
  return { status: 'filho_nao_encontrado' };
}

module.exports = {
  normalizarNomeFilho,
  formatarNomeFilhoParaSelecao,
  selecionarFilhoPorNome,
};
