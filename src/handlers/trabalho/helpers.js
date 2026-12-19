'use strict';

const {
  resolveMessageIdentity,
  resolveIdentityAliases,
  resolveDisplayName,
  getParticipantJids,
  normalizarJidUsuario,
} = require('../../utils/identity');
const { extrairArgumentosComando } = require('../../utils/commandItem');
const { enviarMensagemTico } = require('../../services/tico-messages/socket');
const { getGroupMetadataCached } = require('../grupo/helpers');
const { formatarNumeroBR } = require('../../utils/numberFormat');
const services = require('../../services/trabalho');

function removerPrefixo(texto, comando) {
  return extrairArgumentosComando(texto, comando);
}

function obterContextInfo(msg) {
  const vistos = new Set();
  function procurar(valor, profundidade = 0) {
    if (!valor || typeof valor !== 'object' || vistos.has(valor) || profundidade > 7) return null;
    vistos.add(valor);
    if (valor.contextInfo && typeof valor.contextInfo === 'object') return valor.contextInfo;
    for (const item of Object.values(valor)) {
      const encontrado = procurar(item, profundidade + 1);
      if (encontrado) return encontrado;
    }
    return null;
  }
  return procurar(msg?.message) || procurar(msg?.msg?.message) || null;
}

function unicos(valores) {
  return [...new Set(valores
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim().toLowerCase()))];
}

async function resolverAliases(jidRaw) {
  const principal = normalizarJidUsuario(jidRaw);
  if (!principal) return [];
  try {
    const aliases = await resolveIdentityAliases([principal], { verifiedOnly: true });
    return unicos([principal, ...(aliases || [])]);
  } catch {
    return [principal];
  }
}

async function resolverAutor(msg) {
  const identidade = await resolveMessageIdentity(msg);
  if (!identidade?.canonicalUserId) throw new Error('Não foi possível identificar o autor do comando.');
  const aliasesIdentidade = [
    identidade.senderJid,
    identidade.canonicalUserId,
    ...(identidade.alternateJids || []),
    ...(identidade.verifiedIdentityMappings || []).flatMap(item => [item.pn, item.lid]),
  ];
  const resolvidos = await Promise.all(
    aliasesIdentidade.filter(Boolean).map(resolverAliases),
  );
  return {
    jid: normalizarJidUsuario(identidade.canonicalUserId),
    aliases: unicos([...aliasesIdentidade, ...resolvidos.flat()]),
  };
}

async function resolverDestinatario(sock, idGrupo, msg) {
  const contexto = obterContextInfo(msg);
  const alvoRaw = contexto?.mentionedJid?.[0] || contexto?.participant || null;
  const alvo = normalizarJidUsuario(alvoRaw);
  if (!alvo) {
    throw services.empresa.erroDominio(
      'Marque a pessoa com @menção ou responda a uma mensagem dela.',
      'DESTINATARIO_NAO_MARCADO',
    );
  }

  const aliases = await resolverAliases(alvo);
  const metadata = await getGroupMetadataCached(sock, idGrupo, true);
  const participantes = Array.isArray(metadata?.participants) ? metadata.participants : [];
  const participante = participantes.find(item =>
    getParticipantJids(item).some(jid => aliases.includes(jid)),
  );
  if (!participante) {
    throw services.empresa.erroDominio(
      'A pessoa precisa ser participante deste grupo para receber uma proposta.',
      'DESTINATARIO_FORA_DO_GRUPO',
    );
  }

  const aliasesConfirmados = unicos([...aliases, ...getParticipantJids(participante)]);
  const jidCanonico = normalizarJidUsuario(
    aliasesConfirmados.find(value => value.endsWith('@s.whatsapp.net')) || alvo,
  ) || alvo;
  return { jid: jidCanonico, aliases: aliasesConfirmados };
}

function formatarPrata(valor) {
  return formatarNumeroBR(Math.max(0, Number(valor) || 0)) + ' Pratas';
}

function obterMensagemRespondida(msg) {
  const contexto = obterContextInfo(msg);
  if (contexto?.fromMe !== true || typeof contexto.stanzaId !== 'string' || !contexto.stanzaId.trim()) {
    return null;
  }
  return contexto.stanzaId.trim();
}

function obterIdMensagemEnvio(resultado) {
  const id = resultado?.key?.id || resultado?.message?.key?.id || null;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

function compactarTituloClt(titulo) {
  const original = String(titulo || 'CLT').replace(/\s+/gu, ' ').trim();
  const chave = original
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLocaleUpperCase('pt-BR');

  const titulos = {
    'BENEFICIOS E 13 O SALARIO': 'BENEFÍCIOS',
    'CATALOGO DE CARGOS': 'CARGOS',
    'CATALOGO DE 35 PROFISSOES': 'PROFISSÕES',
    'CADASTRAR BENEFICIO': 'BENEFÍCIO',
    'BENEFICIO CONFIGURADO': 'BENEFÍCIO',
    'BENEFICIO ENCERRADO': 'BENEFÍCIO',
    'LIQUIDACAO DE BENEFICIOS': 'BENEFÍCIOS',
    'LIQUIDACAO FINAL DE BENEFICIOS': 'BENEFÍCIOS · ACERTO',
    'BENEFICIOS DA EMPRESA': 'BENEFÍCIOS',
    'BENEFICIOS E PENDENCIAS': 'BENEFÍCIOS',
    'SOLICITACOES DE FERIAS': 'PEDIDOS DE FÉRIAS',
    'PEDIDO DE FERIAS': 'FÉRIAS',
    'DECIDIR FERIAS': 'FÉRIAS',
    'PEDIDO NAO ENCONTRADO': 'PEDIDO',
    'FERIAS APROVADAS': 'FÉRIAS',
    'FERIAS RECUSADAS': 'FÉRIAS',
    'FERIAS E AFASTAMENTOS': 'FÉRIAS',
    'SOLICITACAO DE FERIAS': 'FÉRIAS',
    'SOLICITACAO DO BOLSA TICO REGISTADA': 'BOLSA TICO',
    'EMPRESA CRIADA': 'EMPRESA',
    'APORTE REALIZADO': 'APORTE',
    'RETIRADA REALIZADA': 'SAQUE',
    'PROPOSTAS ENVIADAS': 'PROPOSTAS',
    '13 O SALARIO PENDENTE': '13.º SALÁRIO',
    '13 O SALARIO PAGO': '13.º SALÁRIO',
    '13 O SALARIO': '13.º SALÁRIO',
    'DESLIGAMENTO CONCLUIDO': 'DEMISSÃO',
    'EXTRATO DA EMPRESA': 'EXTRATO',
    'PAINEL EMPRESARIAL': 'EMPRESA',
    'EMPREGOS DISPONIVEIS': 'EMPREGOS',
    'CANDIDATURA REGISTRADA': 'CANDIDATURA',
    'TURNO CONCLUIDO': 'TURNO',
    'REGISTRO DE PONTO': 'PONTO',
    'REGISTRO ANTIGO DE EMPREGO': 'HISTÓRICO',
    'MEU CONTRATO': 'CONTRATO',
    'FOLHA INDIVIDUAL': 'FOLHA',
    'PEDIDO DE DEMISSAO': 'DEMISSÃO',
    'PROGRESSAO PROFISSIONAL': 'PROMOÇÃO',
    'ENVIAR PROPOSTA': 'PROPOSTA',
    'NOVA PROPOSTA DE EMPREGO': 'PROPOSTA',
    'PROPOSTAS RECEBIDAS': 'PROPOSTAS',
    'PROPOSTA RECEBIDA': 'PROPOSTA',
    'CONTRATO FIRMADO': 'CONTRATO',
    'PROPOSTA RECUSADA': 'PROPOSTA',
    'RESPOSTA DE PROPOSTA': 'PROPOSTA',
    'RESPONDER PROPOSTA': 'PROPOSTA',
    'PROPOSTA NAO ENCONTRADA': 'PROPOSTA',
  };

  if (titulos[chave]) return titulos[chave];
  const nivel = chave.match(/^CARGOS ATE O NIVEL (\d+)$/u);
  if (nivel) return 'CARGOS · NÍVEL ' + nivel[1];
  if (chave.startsWith('FUNCIONARIOS DE ')) return 'EQUIPE';

  return original.toLocaleUpperCase('pt-BR');
}

async function responder(sock, msg, idGrupo, titulo, linhas, options = {}) {
  const tituloCompacto = compactarTituloClt(titulo);
  const cabecalho = options.cabecalho ||
    '💼 *CLT · ' + tituloCompacto + '*';
  const texto = [
    cabecalho,
    '',
    ...linhas,
  ].join('\n');
  const payload = { text: texto };
  if (Array.isArray(options.mentions) && options.mentions.length) payload.mentions = options.mentions;
  return enviarMensagemTico(sock, idGrupo, payload, msg ? { quoted: msg } : {});
}

function mensagemErro(erro) {
  const mensagens = {
    PROPRIETARIO_JA_TEM_EMPRESA: 'Você já possui uma empresa ativa neste grupo.',
    NOME_EMPRESA_EM_USO: 'Este nome já está sendo utilizado por outra empresa.',
    NOME_EMPRESA_INVALIDO: 'O nome precisa ter entre 3 e 40 caracteres.',
    SALDO_EMPRESA_INSUFICIENTE: 'O caixa da empresa não possui saldo suficiente.',
    RESERVA_FOLHA_PROTEGIDA: 'A retirada deixaria a empresa sem reserva para pagar a equipe.',
    CAIXA_EMPRESA_INSUFICIENTE_PARA_CONTRATAR: 'A empresa precisa reforçar o caixa para assumir mais um salário.',
    RESERVA_FOLHA_INCONSISTENTE: 'A reserva da folha não pôde ser atualizada. O contrato foi protegido e precisa de conferência.',
    FUNCIONARIO_NAO_ENCONTRADO: 'Não encontrei contrato ativo ou registro pendente deste participante na sua empresa.',
    SALDO_INSUFICIENTE: 'Você não possui Pratas suficientes para essa operação.',
    SALDO_INSUFICIENTE_TAXA_ABERTURA: 'Você precisa de 2.500 Pratas disponíveis para abrir uma empresa.',
    ESTORNO_TAXA_ABERTURA_FALHOU: 'A abertura falhou e a compensação precisa de conferência administrativa. Não repita o comando até a verificação.',
    SEM_PERMISSAO_EMPRESA: 'Apenas o proprietário pode administrar esta empresa.',
    DESTINATARIO_NAO_MARCADO: 'Marque a pessoa ou responda a uma mensagem dela.',
    DESTINATARIO_FORA_DO_GRUPO: 'A pessoa precisa fazer parte deste grupo.',
    CANDIDATO_JA_EMPREGADO: 'Este participante já possui um contrato ativo.',
    PROPOSTA_PARA_SI: 'Você não pode enviar uma proposta para si mesmo.',
    PROPOSTA_DUPLICADA: 'Já existe uma proposta pendente para este participante.',
    PROPOSTA_NAO_E_SUA: 'Esta proposta não foi enviada para você.',
    PROPOSTA_NAO_ENCONTRADA: 'Não encontrei essa proposta neste grupo.',
    PROPOSTA_INDISPONIVEL: 'Esta proposta já foi respondida ou não está mais disponível.',
    PROPOSTA_EXPIRADA: 'O prazo de aceitação da proposta terminou.',
    SEM_CONTRATO_ATIVO: 'Você não possui um contrato de trabalho ativo neste grupo.',
    CONTRATO_INDISPONIVEL: 'Este contrato não está mais ativo.',
    EMPRESA_NAO_ENCONTRADA: 'Não encontrei sua empresa ativa neste grupo. Crie uma com /empresa criar <nome>.',
    TURNO_EM_ANDAMENTO: 'Seu próximo turno ainda não está disponível.',
    FERIAS_DIAS_INVALIDOS: 'Solicite entre 1 e 30 dias de férias.',
    FERIAS_SALDO_INSUFICIENTE: 'Seu saldo de férias ainda não cobre esse período. Você recebe 1 dia a cada 30 turnos concluídos.',
    FERIAS_JA_EM_ABERTO: 'Você já possui uma solicitação ou afastamento em aberto.',
    FERIAS_DECISAO_INVALIDA: 'Responda ao pedido com /empresa ferias sim ou /empresa ferias nao.',
    FERIAS_SOLICITACAO_NAO_ENCONTRADA: 'Não encontrei uma solicitação de férias pendente vinculada a esta mensagem.',
    FERIAS_SOLICITACAO_EXPIRADA: 'Esta solicitação expirou após sete dias sem decisão.',
    AFASTAMENTO_CONFLITANTE: 'Não é possível sobrepor férias e licença parental.',
    FERIAS_EM_ANDAMENTO: 'Você está em férias. O registro de ponto será liberado após o retorno.',
    LICENCA_PARENTAL_ATIVA: 'Você está em licença parental. O registro de ponto será liberado após o retorno.',
    EXPEDIENTE_FECHADO: 'O expediente está fechado. O horário comercial é das 08:00 às 23:00.',
    JUSTA_CAUSA_ATRASO: 'Você atingiu ou ultrapassou a tolerância de atraso e perdeu o contrato por justa causa.',
    TURNO_JA_PAGO: 'Este turno já foi pago.',
    TRANSACOES_INDISPONIVEIS: 'O banco não suporta transações. O pagamento foi interrompido por segurança.',
    SALARIO_INVALIDO: 'Informe um salário válido por turno.',
    VALOR_INVALIDO: 'Informe uma quantia inteira e positiva.',
    CARGO_INVALIDO: 'Informe um cargo com 2 a 60 caracteres.',
    DECIMO_TERCEIRO_NAO_DISPONIVEL: 'O 13.º salário ainda não completou 360 turnos neste ciclo.',
    DECIMO_TERCEIRO_CONCORRENTE: 'O saldo do 13.º salário foi alterado por outra operação.',
    BENEFICIO_TIPO_INVALIDO: 'Categoria inválida. Use apenas alimentacao.',
    BENEFICIO_VALOR_INVALIDO: 'Informe um valor inteiro válido para o benefício.',
    BENEFICIO_DUPLICADO: 'Este benefício já está ativo para o funcionário.',
    BENEFICIO_NAO_ENCONTRADO: 'Não encontrei este benefício ativo para o funcionário.',
    BENEFICIO_INDISPONIVEL: 'O benefício foi alterado por outra operação.',
    BENEFICIO_CONCORRENTE: 'O benefício foi alterado durante o pagamento.',

  };
  return mensagens[erro?.code] || erro?.message || 'Não foi possível concluir a operação.';
}

async function obterEmpresaDoAutor(idGrupo, autor) {
  return services.empresa.obterEmpresaDoProprietario(idGrupo, autor.aliases);
}

module.exports = {
  removerPrefixo,
  obterContextInfo,
  unicos,
  resolverAliases,
  resolverAutor,
  resolverDestinatario,
  formatarPrata,
  obterMensagemRespondida,
  obterIdMensagemEnvio,
  responder,
  mensagemErro,
  obterEmpresaDoAutor,
  resolveDisplayName,
  services,
  normalizarJidUsuario,
};
