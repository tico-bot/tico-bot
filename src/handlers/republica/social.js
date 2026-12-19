'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Filho = require('../../models/Filho');
const Relacionamento = require('../../models/Relacionamento');
const CarteiraGrupo = require('../../models/CarteiraGrupo');
const RepublicaBeneficio = require('../../models/trabalho/BolsaTico');
const RepublicaLicenca = require('../../models/RepublicaLicenca');
const RepublicaLancamento = require('../../models/RepublicaLancamento');
const RepublicaRenda = require('../../models/RepublicaRenda');
const LancamentoEmpresa = require('../../models/trabalho/LancamentoEmpresa');
const RepublicaEstado = require('../../models/RepublicaEstado');
const ContratoTrabalho = require('../../models/trabalho/ContratoTrabalho');
const { obterSalarioMedioLegado } = require('../../config/trabalho');
const { REGRAS_FAMILIA } = require('../../services/familia/config');
const { alterarGold, getCarteira } = require('../../utils/carteira');
const { resolveJidComLid, resolveIdentityAliases } = require('../../utils/identity');
const { diaBrasilia, modoAtivo } = require('./economia');

const DIA_MS = 24 * 60 * 60 * 1000;
const LICENCA_MS = 2 * DIA_MS;
const BOLSA_BASE_DIA = 200;
const BOLSA_CRIANCA_ATE_7 = 100;
const BOLSA_CRIANCA_ATE_17 = 50;
const BOLSA_TETO_DIA = 600;
const LIMITE_RENDA_PERCAPITA_DIA = 1000;
const LIMITE_PROTECAO_DIA = 1250;
const locks = new Map();

function idadeTico(nascidoEm, agora = Date.now()) {
  return Math.max(0, Math.floor((agora - new Date(nascidoEm || agora).getTime()) / (REGRAS_FAMILIA.DIAS_REAIS_POR_ANO * DIA_MS)));
}

function chaveFamilia(adultos) {
  return adultos.slice().sort().join('|');
}

function calcularBolsa(dependentes = []) {
  const adicionais = dependentes.reduce((total, d) => {
    const idade = Number(d.idade) || 0;
    if (idade < 7) return total + BOLSA_CRIANCA_ATE_7;
    if (idade < 18) return total + BOLSA_CRIANCA_ATE_17;
    return total;
  }, 0);
  return Math.min(BOLSA_TETO_DIA, BOLSA_BASE_DIA + adicionais);
}

function lock(chave, fn) {
  const anterior = locks.get(chave) || Promise.resolve();
  const atual = anterior.catch(() => {}).then(fn);
  locks.set(chave, atual);
  return atual.finally(() => {
    if (locks.get(chave) === atual) locks.delete(chave);
  });
}

async function montarFamilia(idGrupo, usuarioId, candidatos = []) {
  const titular = await resolveJidComLid(usuarioId, idGrupo);
  const relacionamento = await Relacionamento.findOne({
    idGrupo,
    participantes: titular,
  }).lean();
  const adultos = [...new Set((relacionamento?.participantes || [titular]).map(x => String(x).toLowerCase()))];
  const condicoes = adultos.flatMap(id => [{ jidA: id }, { jidB: id }]);
  const filhos = condicoes.length
    ? await Filho.find({ idGrupo, $or: condicoes }).select('_id jidA jidB nome nascidoEm').lean()
    : [];
  const dependentesMap = new Map();
  for (const filho of filhos) {
    dependentesMap.set(String(filho._id), {
      filhoId: filho._id,
      nome: filho.nome || 'Dependente',
      idade: idadeTico(filho.nascidoEm),
    });
  }
  const dependentes = [...dependentesMap.values()];
  return {
    titular,
    adultos,
    dependentes,
    householdKey: chaveFamilia(adultos),
  };
}

async function solicitarBolsa(idGrupo, usuarioId, dependencias = {}) {
  const ModeloBeneficio = dependencias.ModeloBeneficio || RepublicaBeneficio;
  const montarFamiliaAtual = dependencias.montarFamilia || montarFamilia;
  const obterCarteira = dependencias.getCarteira || getCarteira;
  const familia = await montarFamiliaAtual(idGrupo, usuarioId);
  const carteiraTitular = await obterCarteira(familia.titular, idGrupo);
  if (carteiraTitular?.walletLinked || carteiraTitular?.currencyInfo) {
    return { ok: false, motivo: 'CARTEIRA_EXTERNA' };
  }
  const conflito = await ModeloBeneficio.findOne({
    idGrupo,
    ativo: true,
    adultos: { $in: familia.adultos },
    householdKey: { $ne: familia.householdKey },
  }).lean();
  if (conflito) return { ok: false, motivo: 'MEMBRO_JA_VINCULADO' };

  const beneficio = await ModeloBeneficio.findOneAndUpdate(
    { idGrupo, householdKey: familia.householdKey },
    {
      $setOnInsert: {
        idGrupo,
        householdKey: familia.householdKey,
        titularId: familia.titular,
        solicitadoEm: new Date(),
      },
      $set: {
        adultos: familia.adultos,
        dependentes: familia.dependentes,
        ativo: true,
        motivoSuspensao: null,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
  return { ok: true, beneficio, familia };
}

async function obterStatusBolsa(idGrupo, usuarioId, dependencias = {}) {
  const ModeloBeneficio = dependencias.ModeloBeneficio || RepublicaBeneficio;
  const montarFamiliaAtual = dependencias.montarFamilia || montarFamilia;
  const familia = await montarFamiliaAtual(idGrupo, usuarioId);
  const beneficio = await ModeloBeneficio.findOne({
    idGrupo,
    householdKey: familia.householdKey,
  }).lean();
  if (!beneficio) return { ok: false, motivo: 'SEM_SOLICITACAO', familia };
  return {
    ok: true,
    beneficio,
    familia,
    valorDiarioPrevisto: calcularBolsa(beneficio.dependentes || []),
  };
}

async function listarGruposComBolsaAtiva(ModeloBeneficio = RepublicaBeneficio) {
  return ModeloBeneficio.distinct('idGrupo', { ativo: true });
}
async function rendaDiariaMedia(idGrupo, adultos, dias = 7, dependencias = {}) {
  const ModeloRenda = dependencias.RepublicaRenda || RepublicaRenda;
  const ModeloLancamento = dependencias.LancamentoEmpresa || LancamentoEmpresa;
  const ModeloCarteira = dependencias.CarteiraGrupo || CarteiraGrupo;
  const resolverAliases = dependencias.resolveIdentityAliases || resolveIdentityAliases;
  const identidadePorAlias = new Map();

  for (const adulto of adultos) {
    const principal = String(adulto || '').trim().toLowerCase();
    const resolvidos = await resolverAliases([principal], { verifiedOnly: true })
      .catch(() => [principal]);
    for (const alias of new Set([principal, ...(resolvidos || [])])) {
      if (alias) identidadePorAlias.set(String(alias).trim().toLowerCase(), principal);
    }
  }

  const aliases = [...identidadePorAlias.keys()];
  const chaves = [];
  for (let i = 0; i < dias; i++) chaves.push(diaBrasilia(new Date(Date.now() - i * DIA_MS)));
  const diasValidos = new Set(chaves);
  const valoresPorPessoaDia = new Map();
  const diasCobertosPelaRepublica = new Set();
  const diasCobertosPeloCLT = new Set();

  const rendas = await ModeloRenda.find({
    idGrupo,
    usuarioId: { $in: aliases },
    dia: { $in: chaves },
  }).select('usuarioId dia totalBruto').lean();

  for (const renda of rendas) {
    const pessoa = identidadePorAlias.get(String(renda.usuarioId || '').toLowerCase());
    const dia = String(renda.dia || '');
    if (!pessoa || !diasValidos.has(dia)) continue;
    const chave = pessoa + '|' + dia;
    diasCobertosPelaRepublica.add(chave);
    valoresPorPessoaDia.set(
      chave,
      (valoresPorPessoaDia.get(chave) || 0) + (Number(renda.totalBruto) || 0),
    );
  }

  // Com a República desligada, liquidarRenda não cria RepublicaRenda.
  // O ledger CLT passa a ser a fonte de renda verificável para esses dias.
  const desde = new Date(Date.now() - (dias + 1) * DIA_MS);
  const lancamentos = await ModeloLancamento.find({
    idGrupo,
    beneficiarioJid: { $in: aliases },
    tipo: { $in: ['salario', 'ferias', 'decimo_terceiro', 'beneficio'] },
    createdAt: { $gte: desde },
  }).select('beneficiarioJid tipo valor salarioBruto createdAt').lean();

  for (const lancamento of lancamentos) {
    const pessoa = identidadePorAlias.get(String(lancamento.beneficiarioJid || '').toLowerCase());
    const dia = diaBrasilia(new Date(lancamento.createdAt || 0));
    if (!pessoa || !diasValidos.has(dia)) continue;
    const chave = pessoa + '|' + dia;
    if (diasCobertosPelaRepublica.has(chave)) continue;
    const bruto = Math.max(0, Number(lancamento.salarioBruto) || Number(lancamento.valor) || 0);
    valoresPorPessoaDia.set(chave, (valoresPorPessoaDia.get(chave) || 0) + bruto);
    diasCobertosPeloCLT.add(chave);
  }

  // Mantém compatibilidade com salários do sistema de emprego anterior ao CLT.
  const carteiras = await ModeloCarteira.find({
    idGrupo,
    idWhatsApp: { $in: aliases },
  }).select('idWhatsApp goldHistory').lean();

  for (const carteira of carteiras) {
    const pessoa = identidadePorAlias.get(String(carteira.idWhatsApp || '').toLowerCase());
    if (!pessoa) continue;
    for (const item of carteira.goldHistory || []) {
      if (item.type !== 'recebido' || item.item !== 'Salário do emprego') continue;
      const data = new Date(item.date || 0);
      if (!Number.isFinite(data.getTime())) continue;
      const dia = diaBrasilia(data);
      if (!diasValidos.has(dia)) continue;
      const chave = pessoa + '|' + dia;
      if (diasCobertosPelaRepublica.has(chave) || diasCobertosPeloCLT.has(chave)) continue;
      valoresPorPessoaDia.set(chave, (valoresPorPessoaDia.get(chave) || 0) + (Number(item.amount) || 0));
      diasCobertosPeloCLT.add(chave);
    }
  }

  const total = [...valoresPorPessoaDia.values()]
    .reduce((soma, valor) => soma + valor, 0);
  return { total, mediaDia: total / dias };
}

async function obterContratoCLTAtivo(idGrupo, usuarioId) {
  const aliases = await resolveIdentityAliases([usuarioId], { verifiedOnly: true })
    .catch(() => [usuarioId]);
  return ContratoTrabalho.findOne({
    idGrupo,
    funcionarioAliases: { $in: [...new Set([usuarioId, ...(aliases || [])])] },
    status: 'ativo',
  }).lean();
}

async function obterVinculoEmprego(idGrupo, usuarioId) {
  const [carteiraLegada, contrato] = await Promise.all([
    CarteiraGrupo.findOne({
      idGrupo,
      idWhatsApp: usuarioId,
      empregoAtual: { $nin: [null, '', 'desempregado'] },
    }).lean(),
    obterContratoCLTAtivo(idGrupo, usuarioId),
  ]);
  return { carteiraLegada, contrato };
}

async function salarioDiarioMedio(idGrupo, usuarioId, dias = 7) {
  const desde = new Date(Date.now() - dias * DIA_MS);
  const chaves = [];
  for (let i = 0; i < dias; i++) chaves.push(diaBrasilia(new Date(Date.now() - i * DIA_MS)));
  const rendas = await RepublicaRenda.find({
    idGrupo, usuarioId, dia: { $in: chaves },
  }).select('totalSalario').lean();
  const brutoTributavel = rendas.reduce((s, r) => s + (Number(r.totalSalario) || 0), 0);
  if (brutoTributavel > 0) return brutoTributavel / dias;

  // Migração suave: aproveita os salários do histórico local anteriores à activação do modo.
  const carteira = await CarteiraGrupo.findOne({ idGrupo, idWhatsApp: usuarioId }).select('goldHistory').lean();
  const historico = (carteira?.goldHistory || []).filter(item =>
    item.type === 'recebido' && item.item === 'Salário do emprego' &&
    new Date(item.date || 0).getTime() >= desde.getTime()
  );
  const liquidoAnterior = historico.reduce((s, item) => s + (Number(item.amount) || 0), 0);
  return liquidoAnterior / dias;
}

async function avaliarBolsa(beneficio) {
  const renda = await rendaDiariaMedia(beneficio.idGrupo, beneficio.adultos, 7);
  const pessoas = Math.max(1, beneficio.adultos.length + beneficio.dependentes.length);
  const perCapita = renda.mediaDia / pessoas;
  const hoje = diaBrasilia();
  let percentual = 100;
  let situacao = 'elegivel';

  if (perCapita > LIMITE_RENDA_PERCAPITA_DIA) {
    const protecaoAtiva = beneficio.protecaoAte && beneficio.protecaoAte >= hoje;
    if (perCapita <= LIMITE_PROTECAO_DIA && protecaoAtiva) {
      percentual = 50;
      situacao = 'regra_de_protecao';
    } else if (perCapita <= LIMITE_PROTECAO_DIA && !beneficio.protecaoAte) {
      const ate = diaBrasilia(new Date(Date.now() + 7 * DIA_MS));
      beneficio.protecaoAte = ate;
      await beneficio.save();
      percentual = 50;
      situacao = 'regra_de_protecao';
    } else {
      situacao = 'renda_acima_do_limite';
    }
  } else if (beneficio.protecaoAte && beneficio.protecaoAte < hoje) {
    beneficio.protecaoAte = null;
    await beneficio.save();
  }

  const valorIntegral = calcularBolsa(beneficio.dependentes);
  return {
    rendaPerCapita: Math.floor(perCapita),
    valor: situacao === 'renda_acima_do_limite' ? 0 : Math.floor(valorIntegral * percentual / 100),
    situacao,
    pessoas,
  };
}

async function pagarDoFundoSocial(idGrupo, fundo, valor, tipo, categoria, usuarioId, requestId) {
  const montante = Math.floor(Number(valor) || 0);
  const campos = {
    bolsaFamilia: { estado: 'bolsaFamilia', lancamento: 'bolsa_familia', nome: 'Fundo Bolsa Tico' },
    licencaParental: { estado: 'licencaParental', lancamento: 'licenca_parental', nome: 'Fundo de Licença Parental' },
  };
  const destino = campos[fundo];
  if (!destino || montante <= 0 || !usuarioId) return { ok: false, motivo: 'PARAMETROS_INVALIDOS' };
  const carteiraDestino = await getCarteira(usuarioId, idGrupo);
  if (carteiraDestino?.walletLinked || carteiraDestino?.currencyInfo) {
    return { ok: false, motivo: 'CARTEIRA_EXTERNA' };
  }

  const session = await mongoose.startSession();
  let resultado = null;
  try {
    await session.withTransaction(async () => {
      const existente = await RepublicaLancamento.findOne({ idGrupo, requestId }).session(session).lean();
      if (existente) {
        // A transferência e o débito do Tesouro são atómicos; lançamento existente significa pagamento concluído.
        resultado = { ok: true, valor: montante, duplicado: true };
        return;
      }

      const estadoAtual = await RepublicaEstado.findOne({ idGrupo }).session(session).lean();
      const saldo = Number(estadoAtual?.tesouro?.[destino.estado]) || 0;
      if (saldo < montante) {
        resultado = { ok: false, motivo: 'FUNDO_INSUFICIENTE' };
        return;
      }

      await RepublicaLancamento.create([{
        idGrupo, requestId, tipo, fundo: destino.lancamento, categoria,
        valor: montante, origem: destino.nome,
        usuarioId,
        observacao: fundo === 'bolsaFamilia' ? 'Pagamento automático do Bolsa Tico.' : 'Pagamento automático da política social.',
      }], { session });

      const estado = await RepublicaEstado.findOneAndUpdate(
        { idGrupo, ['tesouro.' + destino.estado]: { $gte: montante } },
        { $inc: { ['tesouro.' + destino.estado]: -montante, 'tesouro.gastoTotal': montante } },
        { returnDocument: 'after', session }
      );
      if (!estado) {
        const erro = new Error('FUNDO_INSUFICIENTE');
        erro.code = 'FUNDO_INSUFICIENTE';
        throw erro;
      }
      await alterarGold(usuarioId, idGrupo, montante, categoria, { session });
      resultado = { ok: true, valor: montante };
    });
    return resultado || { ok: false, motivo: 'PAGAMENTO_NAO_CONFIRMADO' };
  } catch (error) {
    if (error?.code === 'FUNDO_INSUFICIENTE' || error?.message === 'FUNDO_INSUFICIENTE') {
      return { ok: false, motivo: 'FUNDO_INSUFICIENTE' };
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

async function processarBolsaGrupo(idGrupo) {
  const beneficios = await RepublicaBeneficio.find({ idGrupo, ativo: true }).lean();
  const hoje = diaBrasilia();
  const pagamentos = [];
  for (const beneficio of beneficios) {
    const chave = 'bolsa:' + beneficio._id + ':' + hoje;
    const resultado = await lock(chave, async () => {
      const atual = await RepublicaBeneficio.findById(beneficio._id);
      if (!atual || !atual.ativo || atual.ultimoPagamentoDia === hoje) return null;

      // Actualiza a composição familiar e a idade dos dependentes em cada apuramento.
      const familiaAtual = await montarFamilia(idGrupo, atual.titularId);
      if (familiaAtual.householdKey !== atual.householdKey) {
        atual.ativo = false;
        atual.motivoSuspensao = 'MUDANCA_FAMILIAR';
        await atual.save();
        return { id: atual.titularId, valor: 0, situacao: 'MUDANCA_FAMILIAR' };
      }
      atual.adultos = familiaAtual.adultos;
      atual.dependentes = familiaAtual.dependentes;
      await atual.save();
      const avaliacao = await avaliarBolsa(atual);
      if (!avaliacao.valor) {
        atual.ultimoPagamentoDia = hoje;
        atual.motivoSuspensao = avaliacao.situacao;
        await atual.save();
        return { id: atual.titularId, valor: 0, situacao: avaliacao.situacao };
      }
      const pago = await pagarDoFundoSocial(
        idGrupo, 'bolsaFamilia', avaliacao.valor, 'beneficio', 'Bolsa Tico',
        atual.titularId, 'bolsa:' + idGrupo + ':' + atual.householdKey + ':' + hoje
      );
      if (!pago.ok) {
        atual.motivoSuspensao = pago.motivo || 'PAGAMENTO_PENDENTE';
        if (pago.motivo === 'CARTEIRA_EXTERNA') atual.ultimoPagamentoDia = hoje;
        await atual.save();
        return { id: atual.titularId, valor: 0, situacao: pago.motivo };
      }
      atual.ultimoPagamentoDia = hoje;
      atual.motivoSuspensao = null;
      await atual.save();
      return { id: atual.titularId, valor: pago.valor, situacao: avaliacao.situacao };
    });
    if (resultado) pagamentos.push(resultado);
  }
  return pagamentos;
}

async function registrarLicencasNascimento(idGrupo, idPessoaQueGestou, outroResponsavel, filho) {
  if (!(await modoAtivo(idGrupo)) || !filho?._id) return [];
  const primeiro = await resolveJidComLid(idPessoaQueGestou, idGrupo);
  const segundo = await resolveJidComLid(outroResponsavel, idGrupo);
  const pais = [
    { usuarioId: primeiro, tipo: 'maternidade' },
    { usuarioId: segundo, tipo: 'paternidade' },
  ].filter(p => p.usuarioId);
  const criadas = [];
  for (const pai of pais) {
    const vinculo = await obterVinculoEmprego(idGrupo, pai.usuarioId);
    if (!vinculo.carteiraLegada && !vinculo.contrato) continue;
    let salarioDiario = Math.max(0, Math.floor(await salarioDiarioMedio(idGrupo, pai.usuarioId, 7)));
    if (salarioDiario <= 0 && vinculo.contrato) {
      salarioDiario = Math.max(0, Math.floor(Number(vinculo.contrato.salarioPorTurno) || 0));
    } else if (salarioDiario <= 0 && vinculo.carteiraLegada) {
      // Compatibilidade temporária para vínculos anteriores ao Tico CLT.
      salarioDiario = obterSalarioMedioLegado(vinculo.carteiraLegada.empregoAtual);
    }
    const inicio = new Date();
    const fim = new Date(inicio.getTime() + LICENCA_MS);
    const filtroLicenca = { idGrupo, usuarioId: pai.usuarioId, filhoId: filho._id };
    let licenca = await RepublicaLicenca.findOne(filtroLicenca);
    const licencaNova = !licenca;
    if (!licenca) {
      try {
        licenca = await RepublicaLicenca.create({
          ...filtroLicenca, tipo: pai.tipo, inicio, fim, salarioDiario,
          ativa: true, pagamentosRealizados: 0,
        });
      } catch (erroCriacao) {
        if (erroCriacao?.code !== 11000) throw erroCriacao;
        licenca = await RepublicaLicenca.findOne(filtroLicenca);
      }
    }
    criadas.push(licenca);

    // Suspende o relógio de faltas durante a licença. No fim das 48h,
    // o trabalhador regressa já fora do cooldown normal, mas ainda dentro
    // da janela de tolerância do emprego.
    if (licencaNova) {
      const retornoJornada = new Date(fim.getTime() - 40 * 60 * 1000);
      if (vinculo.contrato) {
        await ContratoTrabalho.updateOne(
          { _id: vinculo.contrato._id, status: 'ativo' },
          { $set: { ultimoTrabalho: retornoJornada } },
        );
      }
      if (vinculo.carteiraLegada) {
        await CarteiraGrupo.updateOne(
          { _id: vinculo.carteiraLegada._id },
          { $set: { ultimoTrabalho: retornoJornada, avisosEmprego: [] } },
        );
      }
    }

    // Os pagamentos são processados pelo ciclo central, que controla as duas parcelas de 24h.
  }
  return criadas;
}

async function obterLicencaAtiva(idGrupo, usuarioId) {
  const id = await resolveJidComLid(usuarioId, idGrupo);
  return RepublicaLicenca.findOne({
    idGrupo, usuarioId: id, ativa: true, fim: { $gt: new Date() },
  }).sort({ fim: -1 }).lean();
}

async function processarLicencasGrupo(idGrupo) {
  const agora = new Date();
  await RepublicaLicenca.updateMany(
    { idGrupo, ativa: true, fim: { $lte: agora } },
    { $set: { ativa: false } }
  );
  const licencas = await RepublicaLicenca.find({
    idGrupo, salarioDiario: { $gt: 0 }, pagamentosRealizados: { $lt: 2 }, inicio: { $lte: agora },
  }).lean();
  const hoje = diaBrasilia();
  const pagamentos = [];
  for (const licenca of licencas) {
    const parcelasPagas = licenca.pagamentosRealizados || 0;
    if (!licenca.salarioDiario || parcelasPagas >= 2 || agora.getTime() < new Date(licenca.inicio).getTime() + parcelasPagas * DIA_MS) continue;
    const resultado = await lock('licenca:' + licenca._id + ':parcela:' + (parcelasPagas + 1), async () => {
      const atual = await RepublicaLicenca.findById(licenca._id);
      const pagasAgora = atual?.pagamentosRealizados || 0;
      if (!atual || pagasAgora >= 2 || agora.getTime() < new Date(atual.inicio).getTime() + pagasAgora * DIA_MS) return null;
      const numeroPagamento = pagasAgora + 1;
      const pago = await pagarDoFundoSocial(
        idGrupo, 'licencaParental', atual.salarioDiario, 'licenca', 'Licença ' + atual.tipo,
        atual.usuarioId, 'licenca:' + idGrupo + ':' + atual._id + ':parcela:' + numeroPagamento
      );
      if (!pago.ok) return { id: atual.usuarioId, valor: 0, situacao: pago.motivo };
      atual.ultimoPagamentoDia = hoje;
      atual.pagamentosRealizados = numeroPagamento;
      // A licença continua activa até ao fim das 48 horas, mesmo após a segunda parcela.
      await atual.save();
      return { id: atual.usuarioId, valor: pago.valor, tipo: atual.tipo };
    });
    if (resultado) pagamentos.push(resultado);
  }
  return pagamentos;
}

async function registrarLicencasAdocao(idGrupo, responsaveis = [], filho) {
  if (!(await modoAtivo(idGrupo)) || !filho?._id) return [];
  const ids = [...new Set(await Promise.all(
    responsaveis.filter(Boolean).map(id => resolveJidComLid(id, idGrupo))
  ))].filter(Boolean);
  const criadas = [];

  for (const usuarioId of ids) {
    const vinculo = await obterVinculoEmprego(idGrupo, usuarioId);
    if (!vinculo.carteiraLegada && !vinculo.contrato) continue;

    let salarioDiario = Math.max(0, Math.floor(await salarioDiarioMedio(idGrupo, usuarioId, 7)));
    if (salarioDiario <= 0 && vinculo.contrato) {
      salarioDiario = Math.max(0, Math.floor(Number(vinculo.contrato.salarioPorTurno) || 0));
    } else if (salarioDiario <= 0 && vinculo.carteiraLegada) {
      salarioDiario = obterSalarioMedioLegado(vinculo.carteiraLegada.empregoAtual);
    }

    const inicio = new Date();
    const fim = new Date(inicio.getTime() + LICENCA_MS);
    const filtroLicenca = { idGrupo, usuarioId, filhoId: filho._id };
    let licenca = await RepublicaLicenca.findOne(filtroLicenca);
    const licencaNova = !licenca;
    if (!licenca) {
      try {
        licenca = await RepublicaLicenca.create({
          ...filtroLicenca,
          tipo: 'adocao',
          inicio,
          fim,
          salarioDiario,
          ativa: true,
          pagamentosRealizados: 0,
        });
      } catch (erroCriacao) {
        if (erroCriacao?.code !== 11000) throw erroCriacao;
        licenca = await RepublicaLicenca.findOne(filtroLicenca);
      }
    }
    if (!licenca) continue;
    criadas.push(licenca);

    if (licencaNova) {
      const retornoJornada = new Date(fim.getTime() - 40 * 60 * 1000);
      if (vinculo.contrato) {
        await ContratoTrabalho.updateOne(
          { _id: vinculo.contrato._id, status: 'ativo' },
          { $set: { ultimoTrabalho: retornoJornada } },
        );
      }
      if (vinculo.carteiraLegada) {
        await CarteiraGrupo.updateOne(
          { _id: vinculo.carteiraLegada._id },
          { $set: { ultimoTrabalho: retornoJornada, avisosEmprego: [] } },
        );
      }
    }
  }
  return criadas;
}

module.exports = {
  LICENCA_MS,
  BOLSA_BASE_DIA,
  BOLSA_CRIANCA_ATE_7,
  BOLSA_CRIANCA_ATE_17,
  BOLSA_TETO_DIA,
  LIMITE_RENDA_PERCAPITA_DIA,
  calcularBolsa,
  idadeTico,
  montarFamilia,
  solicitarBolsa,
  avaliarBolsa,
  rendaDiariaMedia,
  obterStatusBolsa,
  listarGruposComBolsaAtiva,
  processarBolsaGrupo,
  registrarLicencasNascimento,
  obterLicencaAtiva,
  processarLicencasGrupo,
  registrarLicencasAdocao,
};
