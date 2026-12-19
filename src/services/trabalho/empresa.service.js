'use strict';

const crypto = require('node:crypto');
const repository = require('../../repositories/trabalho');
const carteira = require('../../utils/carteira');
const republicaEconomia = require('../../handlers/republica/economia');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');
const { executarComTransacaoOuFallback } = require('./transacao.service');

function erroDominio(mensagem, codigo) {
  const erro = new Error(mensagem);
  erro.code = codigo;
  return erro;
}

function normalizarNomeEmpresa(nome) {
  return String(nome || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function validarValor(valor) {
  const quantia = Number(valor);
  if (!Number.isSafeInteger(quantia) || quantia <= 0) {
    throw erroDominio('Informe uma quantia inteira e positiva.', 'VALOR_INVALIDO');
  }
  return quantia;
}

function validarProprietario(empresa, aliases) {
  const proprietarios = repository.normalizarAliases(empresa?.ownerAliases || []);
  const solicitante = repository.normalizarAliases(aliases || []);
  if (!solicitante.some(alias => proprietarios.includes(alias))) {
    throw erroDominio('Somente o proprietário pode movimentar o caixa da empresa.', 'SEM_PERMISSAO_EMPRESA');
  }
}

async function criarEmpresa({ idGrupo, ownerJid, ownerAliases = [], nome, descricao = '' }) {
  const nomeNormalizado = normalizarNomeEmpresa(nome);
  const nomeOriginal = String(nome || '').trim().replace(/\s+/g, ' ');
  const aliases = repository.normalizarAliases([ownerJid, ...ownerAliases]);
  const taxaAbertura = CONFIG_TICO_CLT.empresa.taxaAbertura;

  if (!idGrupo?.endsWith('@g.us')) {
    throw erroDominio('A criação de empresas funciona dentro de grupos.', 'GRUPO_INVALIDO');
  }
  if (nomeOriginal.length < 3 || nomeOriginal.length > 40 || !nomeNormalizado) {
    throw erroDominio('O nome da empresa precisa ter entre 3 e 40 caracteres.', 'NOME_EMPRESA_INVALIDO');
  }
  if (!ownerJid || aliases.length === 0) {
    throw erroDominio('Não foi possível identificar o proprietário.', 'PROPRIETARIO_INVALIDO');
  }

  const existente = await repository.buscarEmpresaDoProprietario(idGrupo, aliases);
  if (existente) {
    throw erroDominio('Você já possui uma empresa ativa neste grupo.', 'PROPRIETARIO_JA_TEM_EMPRESA');
  }
  const nomeOcupado = await repository.buscarEmpresaPorNome(idGrupo, nomeNormalizado);
  if (nomeOcupado) {
    throw erroDominio('Já existe uma empresa com esse nome neste grupo.', 'NOME_EMPRESA_EM_USO');
  }

  const dadosEmpresa = {
    idGrupo,
    nome: nomeOriginal,
    nomeNormalizado,
    descricao: String(descricao || '').trim().slice(0, 240),
    ownerJid,
    ownerAliases: aliases,
    saldo: 0,
    status: 'ativa',
  };
  const requestId = 'tico-clt-abertura:' + crypto.randomUUID();
  const descricaoTaxa = 'Taxa de abertura da empresa ' + nomeOriginal;

  async function debitarTaxa(session) {
    try {
      await carteira.alterarGold(
        ownerJid,
        idGrupo,
        -taxaAbertura,
        descricaoTaxa,
        session ? { session } : {},
      );
    } catch (erro) {
      if (erro instanceof RangeError || /saldo insuficiente/i.test(String(erro?.message || ''))) {
        throw erroDominio(
          'Você precisa de ' + taxaAbertura.toLocaleString('pt-BR') +
            ' Pratas para pagar a taxa de abertura.',
          'SALDO_INSUFICIENTE_TAXA_ABERTURA',
        );
      }
      throw erro;
    }
  }

  async function arrecadarTaxa(session) {
    return republicaEconomia.arrecadar(
      idGrupo,
      taxaAbertura,
      'Taxa de abertura de empresa (Tico CLT)',
      'Registro da empresa: ' + nomeOriginal,
      requestId,
      {
        usuarioId: ownerJid,
        responsavelId: ownerJid,
        observacao: 'Taxa única de abertura; não integra o capital social da empresa.',
        ...(session ? { session } : {}),
      },
    );
  }

  const executar = async session => {
    await debitarTaxa(session);
    const criada = await repository.criarEmpresa(dadosEmpresa, session ? { session } : {});
    await arrecadarTaxa(session);
    return { empresa: criada, taxaAbertura };
  };

  const fallback = async () => {
    let debitoRealizado = false;
    let criada = null;
    try {
      await debitarTaxa(null);
      debitoRealizado = true;
      criada = await repository.criarEmpresa(dadosEmpresa);
      await arrecadarTaxa(null);
      return { empresa: criada, taxaAbertura };
    } catch (erro) {
      const falhasEstorno = [];
      if (criada?._id) {
        try {
          await repository.removerEmpresa(idGrupo, criada._id);
        } catch (falha) {
          falhasEstorno.push('remoção da empresa: ' + (falha?.message || falha));
        }
      }
      if (debitoRealizado) {
        try {
          await carteira.alterarGold(
            ownerJid,
            idGrupo,
            taxaAbertura,
            'Estorno da taxa de abertura não concluída',
          );
        } catch (falha) {
          falhasEstorno.push('devolução das Pratas: ' + (falha?.message || falha));
        }
      }
      if (falhasEstorno.length) {
        console.error('[TicoCLT] Falha ao compensar abertura de empresa:', falhasEstorno);
        throw erroDominio(
          'A abertura falhou e a compensação financeira precisa de conferência administrativa.',
          'ESTORNO_TAXA_ABERTURA_FALHOU',
        );
      }
      throw erro;
    }
  };

  try {
    return await executarComTransacaoOuFallback(executar, fallback);
  } catch (erro) {
    if (erro?.code === 11000) {
      throw erroDominio('O nome ou proprietário já está vinculado a uma empresa ativa.', 'EMPRESA_DUPLICADA');
    }
    throw erro;
  }
}

async function obterEmpresaDoProprietario(idGrupo, ownerAliases) {
  const empresa = await repository.buscarEmpresaDoProprietario(idGrupo, ownerAliases);
  if (!empresa) throw erroDominio('Você ainda não possui uma empresa neste grupo. Use /empresa criar <nome>.', 'EMPRESA_NAO_ENCONTRADA');
  return empresa;
}

async function obterEmpresaPorId(idGrupo, empresaId) {
  const empresa = await repository.buscarEmpresaPorId(idGrupo, empresaId);
  if (!empresa || empresa.status !== 'ativa') {
    throw erroDominio('Esta empresa não está disponível.', 'EMPRESA_NAO_ENCONTRADA');
  }
  return empresa;
}

async function aplicarAporte({ empresa, idGrupo, ownerJid, ownerAliases = [], valor }) {
  validarProprietario(empresa, [ownerJid, ...ownerAliases]);
  const quantia = validarValor(valor);
  const requestId = crypto.randomUUID();

  const executar = async session => {
    const antes = await repository.buscarEmpresaPorId(idGrupo, empresa._id, { session });
    if (!antes || antes.status !== 'ativa') {
      throw erroDominio('A empresa não está mais ativa.', 'EMPRESA_NAO_ENCONTRADA');
    }
    await carteira.alterarGold(ownerJid, idGrupo, -quantia, 'Aporte na empresa ' + antes.nome, { session });
    const atualizada = await repository.atualizarSaldoEmpresa(
      idGrupo, empresa._id, {}, quantia, { session },
    );
    if (!atualizada) throw erroDominio('Não foi possível creditar o caixa da empresa.', 'EMPRESA_ATUALIZACAO_FALHOU');
    await repository.registrarLancamento({
      idGrupo,
      empresaId: empresa._id,
      requestId,
      tipo: 'aporte',
      responsavelJid: ownerJid,
      valor: quantia,
      saldoAnterior: antes.saldo,
      saldoPosterior: atualizada.saldo,
      descricao: 'Aporte de capital pelo proprietário',
    }, { session });
    return { empresa: atualizada, valor: quantia };
  };

  const fallback = async () => {
    const antes = await repository.buscarEmpresaPorId(idGrupo, empresa._id);
    if (!antes || antes.status !== 'ativa') throw erroDominio('A empresa não está mais ativa.', 'EMPRESA_NAO_ENCONTRADA');
    await carteira.alterarGold(ownerJid, idGrupo, -quantia, 'Aporte na empresa ' + antes.nome);
    let atualizada;
    try {
      atualizada = await repository.atualizarSaldoEmpresa(idGrupo, empresa._id, {}, quantia);
      if (!atualizada) throw erroDominio('Não foi possível creditar o caixa da empresa.', 'EMPRESA_ATUALIZACAO_FALHOU');
      await repository.registrarLancamento({
        idGrupo, empresaId: empresa._id, requestId, tipo: 'aporte',
        responsavelJid: ownerJid, valor: quantia,
        saldoAnterior: antes.saldo, saldoPosterior: atualizada.saldo,
        descricao: 'Aporte de capital pelo proprietário',
      });
      return { empresa: atualizada, valor: quantia };
    } catch (erro) {
      if (atualizada) {
        await repository.atualizarSaldoEmpresa(idGrupo, empresa._id, { saldo: { $gte: quantia } }, -quantia)
          .catch(() => {});
      }
      await carteira.alterarGold(ownerJid, idGrupo, quantia, 'Estorno de aporte não concluído')
        .catch(estorno => console.error('[TicoCLT] Falha crítica ao estornar aporte:', estorno?.message || estorno));
      throw erro;
    }
  };

  return executarComTransacaoOuFallback(executar, fallback);
}

async function retirarDoCaixa({ empresa, idGrupo, ownerJid, ownerAliases = [], valor }) {
  validarProprietario(empresa, [ownerJid, ...ownerAliases]);
  const quantia = validarValor(valor);
  const requestId = crypto.randomUUID();

  const executar = async session => {
    const atualizada = await repository.retirarSaldoLivreEmpresa(
      idGrupo, empresa._id, quantia, { session },
    );
    if (!atualizada) {
      const erro = erroDominio(
        'A retirada ultrapassaria a reserva necessária para a próxima folha salarial.',
        'RESERVA_FOLHA_PROTEGIDA',
      );
      throw erro;
    }
    await carteira.alterarGold(ownerJid, idGrupo, quantia, 'Retirada da empresa ' + empresa.nome, { session });
    await repository.registrarLancamento({
      idGrupo, empresaId: empresa._id, requestId, tipo: 'saque',
      responsavelJid: ownerJid, valor: quantia,
      saldoAnterior: atualizada.saldo + quantia, saldoPosterior: atualizada.saldo,
      descricao: 'Retirada de capital pelo proprietário',
    }, { session });
    return { empresa: atualizada, valor: quantia };
  };

  const fallback = async () => {
    const atualizada = await repository.retirarSaldoLivreEmpresa(
      idGrupo,
      empresa._id,
      quantia,
    );
    if (!atualizada) {
      throw erroDominio(
        'A retirada ultrapassaria a reserva necessária para a próxima folha salarial.',
        'RESERVA_FOLHA_PROTEGIDA',
      );
    }
    let creditado = false;
    try {
      await carteira.alterarGold(ownerJid, idGrupo, quantia, 'Retirada da empresa ' + empresa.nome);
      creditado = true;
      await repository.registrarLancamento({
        idGrupo, empresaId: empresa._id, requestId, tipo: 'saque',
        responsavelJid: ownerJid, valor: quantia,
        saldoAnterior: atualizada.saldo + quantia, saldoPosterior: atualizada.saldo,
        descricao: 'Retirada de capital pelo proprietário',
      });
      return { empresa: atualizada, valor: quantia };
    } catch (erro) {
      if (creditado) {
        await carteira.alterarGold(ownerJid, idGrupo, -quantia, 'Estorno de retirada não concluída')
          .catch(estorno => console.error('[TicoCLT] Falha crítica ao estornar retirada:', estorno?.message || estorno));
      }
      await repository.atualizarSaldoEmpresa(idGrupo, empresa._id, {}, quantia).catch(() => {});
      throw erro;
    }
  };

  return executarComTransacaoOuFallback(executar, fallback);
}

module.exports = {
  erroDominio,
  validarValor,
  validarProprietario,
  normalizarNomeEmpresa,
  criarEmpresa,
  obterEmpresaDoProprietario,
  obterEmpresaPorId,
  aplicarAporte,
  retirarDoCaixa,
};
