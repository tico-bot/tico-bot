'use strict';

const mongoose = require('mongoose');
const { Schema } = mongoose;

const ETAPAS_ANTI_LINK = [
  'recepcao',
  'deduplicacao',
  'encaminhamento',
  'analise',
  'extracao',
  'deteccao',
  'configuracao',
  'identidade',
  'decisao',
  'exclusao',
  'remocao',
  'notificacao',
  'erro',
];

const auditoriaListaCurta = (maxItens, maxLength = 100) => ({
  type: [{ type: String, trim: true, maxlength: maxLength }],
  default: undefined,
  validate: {
    validator: valores => !Array.isArray(valores) || valores.length <= maxItens,
    message: 'A lista de auditoria excede o limite permitido.',
  },
});

const deteccaoAntiLinkSchema = new Schema({
  tipo: {
    type: String,
    enum: [
      'url',
      'convite-grupo',
      'link-pagamento',
      'metadado-pagamento',
      'conteudo-estruturado',
      'outro',
      'nao-detectado',
    ],
    default: null,
  },
  regra: { type: String, default: null, trim: true, maxlength: 120 },
  quantidadeSinais: { type: Number, default: null, min: 0, max: 1000 },
  indicadores: auditoriaListaCurta(30, 100),
  camposAnalisados: auditoriaListaCurta(40, 100),
  dominiosDetectados: { type: Number, default: null, min: 0, max: 500 },
  dominiosComuns: { type: Number, default: null, min: 0, max: 500 },
  conviteGrupoNativo: { type: Boolean, default: null },
  gruposMencionadosExternos: { type: Number, default: null, min: 0, max: 500 },
  linkConviteWhatsApp: { type: Boolean, default: null },
  spamMigracaoGrupo: { type: Boolean, default: null },
  violacaoAntiLinkGp: { type: Boolean, default: null },
  mensagemPagamento: { type: Boolean, default: null },
  linkBloqueado: { type: Boolean, default: null },
}, { _id: false, minimize: true });

const identidadeAntiLinkSchema = new Schema({
  estado: {
    type: String,
    enum: [
      'nao-avaliada',
      'validada',
      'nao-resolvida',
      'ambigua',
      'invalida',
      'nao-aplicavel',
    ],
    default: 'nao-avaliada',
  },
  tipoRemetente: {
    type: String,
    enum: ['pn', 'lid', 'outro', 'desconhecido'],
    default: 'desconhecido',
  },
  tipoParticipante: {
    type: String,
    enum: ['pn', 'lid', 'outro', 'desconhecido'],
    default: 'desconhecido',
  },
  fonteValidacao: {
    type: String,
    enum: [
      'metadados-grupo',
      'mapeamento-verificado',
      'nao-resolvido',
      'nao-aplicavel',
    ],
    default: 'nao-aplicavel',
  },
  papelNoGrupo: {
    type: String,
    enum: ['admin', 'membro', 'desconhecido', 'nao-avaliado'],
    default: 'nao-avaliado',
  },
  verificacaoAdmin: {
    type: String,
    enum: ['admin', 'membro', 'falhou', 'nao-avaliada'],
    default: 'nao-avaliada',
  },
  quantidadeIdentidadesAlternativas: { type: Number, default: null, min: 0, max: 20 },
}, { _id: false, minimize: true });

const configuracaoAntiLinkSchema = new Schema({
  antiLinkAtivo: { type: Boolean, default: null },
  antiLinkGpAtivo: { type: Boolean, default: null },
  antiLinkMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: null },
  antiLinkGpMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: null },
  quantidadeLinksPermitidos: { type: Number, default: null, min: 0, max: 1000 },
  origemConfiguracao: {
    type: String,
    enum: ['cache-grupo', 'consulta-fallback', 'nao-encontrada'],
    default: 'nao-encontrada',
  },
}, { _id: false, minimize: true });

const analiseAntiLinkSchema = new Schema({
  camposTextoExtraidos: auditoriaListaCurta(40, 100),
  camposUrlPagamento: auditoriaListaCurta(40, 100),
  quantidadeCamposTexto: { type: Number, default: null, min: 0, max: 1000 },
  caracteresExtraidos: { type: Number, default: null, min: 0, max: 12000 },
  caracteresNormalizados: { type: Number, default: null, min: 0, max: 12000 },
  textoAlterado: { type: Boolean, default: null },
  nfkcAlterouTexto: { type: Boolean, default: null },
  caracteresFormatacaoInvisivel: { type: Number, default: null, min: 0, max: 12000 },
  esquemasObfuscados: { type: Number, default: null, min: 0, max: 100 },
  separadoresDominioObfuscados: { type: Number, default: null, min: 0, max: 500 },
  metadadosPagamentoPresentes: { type: Boolean, default: null },
  metadadosPagamentoAnalisados: { type: Boolean, default: null },
  providerParamsParseados: { type: Boolean, default: null },
  messageParamsParseados: { type: Boolean, default: null },
  quantidadeCamposUrlPagamento: { type: Number, default: null, min: 0, max: 500 },
}, { _id: false, minimize: true });

const moderacaoAntiLinkSchema = new Schema({
  operacao: {
    type: String,
    enum: [
      'excluir-mensagem',
      'remover-participante',
      'advertir',
      'notificar',
      'nenhuma',
    ],
    default: null,
  },
  estado: {
    type: String,
    enum: [
      'nao-iniciada',
      'solicitada',
      'concluida',
      'confirmada',
      'falhou',
      'nao-confirmada',
      'nao-aplicavel',
    ],
    default: 'nao-iniciada',
  },
  modoSolicitado: {
    type: String,
    enum: ['del', 'adv', 'ban', 'adv_del'],
    default: null,
  },
  modoExecutado: {
    type: String,
    enum: ['del', 'adv', 'ban', 'adv_del'],
    default: null,
  },
  fontesFiltros: auditoriaListaCurta(12, 48),
  tentativa: { type: Boolean, default: null },
  contingencia: { type: Boolean, default: false },
  alvoTipo: {
    type: String,
    enum: ['pn', 'lid', 'nao-aplicavel'],
    default: 'nao-aplicavel',
  },
  codigoResposta: { type: String, default: null, trim: true, maxlength: 12 },
  idRespostaHash: { type: String, default: null, trim: true, match: /^[a-f0-9]{32}$/ },
  respostaRecebida: { type: Boolean, default: null },
  alvoCorrespondenteResposta: { type: Boolean, default: null },
  confirmadoPeloWhatsapp: { type: Boolean, default: null },
  consequenciaFinal: {
    type: String,
    enum: [
      'participante-removido-mensagem-apagada',
      'participante-removido-mensagem-nao-apagada',
      'mensagem-apagada-e-advertencia-enviada',
      'mensagem-apagada',
      'advertencia-enviada',
      'mensagem-apagada-sem-advertencia-confirmada',
      'advertencia-enviada-sem-exclusao-confirmada',
      'remocao-nao-confirmada',
      'falha',
      'nenhuma',
    ],
    default: null,
  },
  motivo: { type: String, default: null, trim: true, maxlength: 120 },
}, { _id: false, minimize: true });

const recepcaoAntiLinkSchema = new Schema({
  tipoUpsert: { type: String, default: 'unknown', trim: true, maxlength: 32 },
  elegivelPorPolitica: { type: Boolean, default: false },
  elegivelParaProcessamento: { type: Boolean, default: false },
  motivoElegibilidade: { type: String, default: null, trim: true, maxlength: 100 },
  payloadDisponivel: { type: Boolean, default: false },
  fromMe: { type: Boolean, default: null },
  tipoJidConversa: { type: String, default: 'unknown', trim: true, maxlength: 40 },
  idMensagemDisponivel: { type: Boolean, default: false },
  correlacaoConfiavel: { type: Boolean, default: false },
  ordemRecepcaoProcesso: { type: Number, default: null, min: 1 },
  socketPrincipalDisponivel: { type: Boolean, default: null },
  receivedAt: { type: Date, default: Date.now },
}, { _id: false, minimize: true });

const auditoriaAntiLinkSchema = new Schema({
  versao: { type: Number, default: 1, min: 1, max: 1 },
  incidenteId: { type: String, required: true, trim: true, maxlength: 64 },
  correlacaoId: { type: String, required: true, trim: true, maxlength: 160 },
  mensagemId: { type: String, default: null, trim: true, maxlength: 180 },
  etapa: { type: String, required: true, enum: ETAPAS_ANTI_LINK },
  ator: {
    type: String,
    required: true,
    enum: ['tico-principal', 'sentinela', 'anti-link', 'whatsapp', 'sistema'],
  },
  origemSocket: {
    type: String,
    enum: ['tico-principal', 'sentinela'],
    default: null,
  },
  sentinelaId:{type:String,enum:[null,'sentinela-1','sentinela-2'],default:null},
  acao: {
    type: String,
    enum: [
      'recebeu-mensagem',
      'encaminhou',
      'deduplicou',
      'analisou',
      'detectou',
      'validou-identidade',
      'decidiu',
      'excluiu-mensagem',
      'removeu-participante',
      'enviou-notificacao',
      'ignorou',
      'erro',
    ],
    default: null,
  },
  resultado: {
    type: String,
    required: true,
    enum: ['iniciado', 'sucesso', 'falha', 'ignorado', 'nao-confirmado', 'indeterminado'],
  },
  motivo: { type: String, default: null, trim: true, maxlength: 300 },
  tiposMensagem: auditoriaListaCurta(20, 100),
  recepcao: { type: recepcaoAntiLinkSchema, default: undefined },
  analise: { type: analiseAntiLinkSchema, default: undefined },
  deteccao: { type: deteccaoAntiLinkSchema, default: undefined },
  configuracao: { type: configuracaoAntiLinkSchema, default: undefined },
  identidade: { type: identidadeAntiLinkSchema, default: undefined },
  moderacao: { type: moderacaoAntiLinkSchema, default: undefined },
}, {
  _id: false,
  minimize: true,
});

// A Sentinela observa e encaminha. O esquema impede que um evento atribua
// a ela qualquer consequência de moderação.
auditoriaAntiLinkSchema.pre('validate', function validarPapelDaSentinela() {
  if(this.sentinelaId&&this.origemSocket!=='sentinela')this.invalidate('sentinelaId','Identificador de observadora exige origem Sentinela.');
  if (this.ator !== 'sentinela') return;

  const acoesObservadoras = new Set([
    'recebeu-mensagem',
    'encaminhou',
    'deduplicou',
    'ignorou',
    'erro',
  ]);
  const etapasObservadoras = new Set([
    'recepcao',
    'deduplicacao',
    'encaminhamento',
    'erro',
  ]);

  if (this.acao && !acoesObservadoras.has(this.acao)) {
    this.invalidate('acao', 'A Sentinela não executa análise nem moderação.');
  }
  if (!etapasObservadoras.has(this.etapa)) {
    this.invalidate('etapa', 'A Sentinela só pode registar observação e encaminhamento.');
  }
  if (this.moderacao?.operacao && this.moderacao.operacao !== 'nenhuma') {
    this.invalidate('moderacao.operacao', 'A Sentinela não executa consequências de moderação.');
  }
  if (this.deteccao) {
    this.invalidate('deteccao', 'A Sentinela encaminha a mensagem sem classificar a violação.');
  }
  if (this.identidade) {
    this.invalidate('identidade', 'A validação de identidade pertence ao processamento do Tico principal.');
  }
});

// Uma remoção só pode ser marcada como confirmada quando houver confirmação
// explícita do WhatsApp, nunca apenas porque a chamada foi iniciada.
auditoriaAntiLinkSchema.pre('validate', function validarConfirmacaoDeRemocao() {
  if (this.moderacao?.operacao !== 'remover-participante') return;

  const estadoConfirmado = this.moderacao.estado === 'confirmada';
  const respostaConfirmada = this.moderacao.confirmadoPeloWhatsapp === true;

  if (estadoConfirmado !== respostaConfirmada) {
    this.invalidate(
      'moderacao.confirmadoPeloWhatsapp',
      'O estado da remoção deve corresponder à confirmação explícita do WhatsApp.'
    );
  }
  if (estadoConfirmado && this.moderacao.alvoCorrespondenteResposta === false) {
    this.invalidate(
      'moderacao.alvoCorrespondenteResposta',
      'A resposta de remoção não corresponde à identidade validada do participante.'
    );
  }
});

const auditoriaModeradorSchema = new Schema({
  versao: { type: Number, default: 1, min: 1, max: 1 },
  evento: {
    type: String,
    required: true,
    enum: ['cargo-concedido', 'cargo-removido', 'permissao-utilizada'],
  },
  papelAtor: {
    type: String,
    required: true,
    enum: ['administrador', 'moderador'],
  },
  fase: {
    type: String,
    enum: ['autorizacao', 'execucao'],
    default: 'autorizacao',
  },
  comando: { type: String, default: null, trim: true, maxlength: 80 },
  operacao: {
    type: String,
    required: true,
    enum: ['individual', 'mass', 'read', 'quoted', 'manage'],
  },
  resultado: {
    type: String,
    required: true,
    enum: ['sucesso', 'autorizada', 'negada', 'ignorada', 'falha'],
  },
  motivo: { type: String, default: null, trim: true, maxlength: 300 },
  atorJid: { type: String, required: true, trim: true, maxlength: 120 },
  alvosJids: {
    type: [{ type: String, trim: true, maxlength: 120 }],
    default: undefined,
    validate: {
      validator: valores => !Array.isArray(valores) || valores.length <= 10,
      message: 'A auditoria de moderadores aceita no máximo dez alvos por evento.',
    },
  },
}, { _id: false, minimize: true });

const BotLogSchema = new mongoose.Schema({
  tipo: {
    type: String,
    enum: ['cmd', 'erro', 'warn', 'info'],
    required: true,
    index: true,
  },
  mensagem: { type: String, required: true, maxlength: 2000 },
  comando: { type: String, default: null, maxlength: 180 },
  detalhe: { type: String, default: null, maxlength: 2000 },
  usuario: { type: String, default: null, maxlength: 120 },
  grupo: { type: String, default: null, maxlength: 120 },
  origem: { type: String, default: 'bot', maxlength: 40 },
  timestamp: { type: Date, default: Date.now },
  // Blocos opcionais e específicos de domínio preservam os logs gerais legados.
  auditoriaAntiLink: { type: auditoriaAntiLinkSchema, default: undefined },
  auditoriaModerador: { type: auditoriaModeradorSchema, default: undefined },
  auditoriaCriaturas: {type:Schema.Types.Mixed,default:undefined},
}, {
  versionKey: false,
  minimize: true,
});

BotLogSchema.index({ timestamp: -1, tipo: 1 });
BotLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
BotLogSchema.index(
  { grupo: 1, 'auditoriaModerador.evento': 1, timestamp: -1 },
  {
    name: 'botlog_moderadores_grupo_evento_data',
    partialFilterExpression: { 'auditoriaModerador.evento': { $exists: true } },
  }
);
BotLogSchema.index(
  { 'auditoriaAntiLink.incidenteId': 1, timestamp: 1 },
  {
    name: 'botlog_antilink_incidente_timeline',
    partialFilterExpression: { 'auditoriaAntiLink.incidenteId': { $exists: true } },
  }
);
BotLogSchema.index(
  { 'auditoriaAntiLink.correlacaoId': 1, timestamp: 1 },
  {
    name: 'botlog_antilink_correlacao_timeline',
    partialFilterExpression: { 'auditoriaAntiLink.correlacaoId': { $exists: true } },
  }
);
BotLogSchema.index(
  { 'auditoriaAntiLink.etapa': 1, timestamp: -1 },
  {
    name: 'botlog_antilink_etapa_data',
    partialFilterExpression: { 'auditoriaAntiLink.etapa': { $exists: true } },
  }
);

BotLogSchema.index({origem:1,timestamp:1},{unique:true,name:'creatures_metrics_minute',partialFilterExpression:{origem:'tico-creatures-metrics'}});

module.exports = mongoose.models.BotLog || mongoose.model('BotLog', BotLogSchema);
