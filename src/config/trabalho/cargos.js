'use strict';

const CARGOS_BASE = Object.freeze([
  { tier: 1, nivelMin: 1, slug: 'entregador_pizza', nome: '🛵 Entregador de Pizza', descricao: 'Entregar pizzas quentes pela cidade' },
  { tier: 1, nivelMin: 1, slug: 'ajudante_limpeza', nome: '🧹 Ajudante de Limpeza', descricao: 'Manter escritórios e lojas limpos' },
  { tier: 1, nivelMin: 1, slug: 'repositor_estoque', nome: '📦 Repositor de Estoque', descricao: 'Organizar prateleiras e caixas' },
  { tier: 1, nivelMin: 1, slug: 'passeador_caes', nome: '🐕 Passeador de Cães', descricao: 'Passear com pets dos moradores' },
  { tier: 1, nivelMin: 1, slug: 'atendente_cafe', nome: '☕ Atendente de Cafeteria', descricao: 'Servir cafés expresso e salgados' },
  { tier: 1, nivelMin: 1, slug: 'lavador_carros', nome: '🚗 Lavador de Carros', descricao: 'Lavar e encerar veículos de clientes' },
  { tier: 1, nivelMin: 1, slug: 'panfleteiro', nome: '📜 Panfleteiro de Rua', descricao: 'Distribuir panfletos comerciais' },

  { tier: 2, nivelMin: 10, slug: 'vendedor_loja', nome: '🏪 Vendedor de Loja', descricao: 'Atender clientes e bater metas de vendas' },
  { tier: 2, nivelMin: 10, slug: 'mecanico_assist', nome: '🔧 Assistente de Mecânico', descricao: 'Consertar motores e trocar óleo' },
  { tier: 2, nivelMin: 10, slug: 'auxiliar_cozinha', nome: '🧑‍🍳 Auxiliar de Cozinha', descricao: 'Preparar pratos em restaurantes' },
  { tier: 2, nivelMin: 10, slug: 'telemarketing', nome: '📞 Atendente de Telemarketing', descricao: 'Atendimento ao cliente e suporte' },
  { tier: 2, nivelMin: 10, slug: 'motorista_app', nome: '🚖 Motorista de Aplicativo', descricao: 'Transportar passageiros na cidade' },
  { tier: 2, nivelMin: 10, slug: 'seguranca_eventos', nome: '🛡️ Segurança de Eventos', descricao: 'Proteger shows e eventos fechados' },
  { tier: 2, nivelMin: 10, slug: 'barbeiro', nome: '💇 Barbeiro / Cabeleireiro', descricao: 'Realizar cortes e barbas modernos' },

  { tier: 3, nivelMin: 25, slug: 'desenvolvedor_ti', nome: '💻 Desenvolvedor de Software', descricao: 'Programar sistemas e resolver bugs' },
  { tier: 3, nivelMin: 25, slug: 'chef_cozinha', nome: '👨‍🍳 Chef de Cozinha', descricao: 'Comandar equipe de alta gastronomia' },
  { tier: 3, nivelMin: 25, slug: 'mecanico_chefe', nome: '⚙️ Mecânico Chefe', descricao: 'Diagnosticar e reparar veículos' },
  { tier: 3, nivelMin: 25, slug: 'fotografo_prof', nome: '📸 Fotógrafo Profissional', descricao: 'Ensaios e cobertura de eventos' },
  { tier: 3, nivelMin: 25, slug: 'designer_grafico', nome: '🎨 Designer Gráfico', descricao: 'Criar identidades visuais' },
  { tier: 3, nivelMin: 25, slug: 'personal_trainer', nome: '🏋️ Personal Trainer', descricao: 'Treinos e acompanhamento físico' },
  { tier: 3, nivelMin: 25, slug: 'analista_financeiro', nome: '📊 Analista Financeiro', descricao: 'Análise de investimentos e custos' },

  { tier: 4, nivelMin: 45, slug: 'gerente_loja', nome: '👔 Gerente Geral de Loja', descricao: 'Gerenciar equipes, estoque e vendas' },
  { tier: 4, nivelMin: 45, slug: 'engenheiro_civil', nome: '🏗️ Engenheiro Civil', descricao: 'Supervisionar obras de infraestrutura' },
  { tier: 4, nivelMin: 45, slug: 'medico_especialista', nome: '🩺 Médico Especialista', descricao: 'Consultas e diagnósticos avançados' },
  { tier: 4, nivelMin: 45, slug: 'advogado_senior', nome: '⚖️ Advogado Sênior', descricao: 'Defesa de processos nos tribunais' },
  { tier: 4, nivelMin: 45, slug: 'diretor_producao', nome: '🎬 Diretor de Produção', descricao: 'Comandar gravações e grandes projetos' },
  { tier: 4, nivelMin: 45, slug: 'gerente_projetos', nome: '🚀 Gerente de Projetos (PM)', descricao: 'Planejar cronogramas e entregas' },
  { tier: 4, nivelMin: 45, slug: 'piloto_comercial', nome: '✈️ Piloto Comercial', descricao: 'Comandar voos internacionais' },

  { tier: 5, nivelMin: 70, slug: 'ceo_executivo', nome: '🏢 Diretor Executivo (CEO)', descricao: 'Decisões estratégicas de multinacional' },
  { tier: 5, nivelMin: 70, slug: 'investidor_anjo', nome: '💎 Investidor Anjo / VC', descricao: 'Aportar capital em grandes negócios' },
  { tier: 5, nivelMin: 70, slug: 'cirurgiao_chefe', nome: '🏥 Cirurgião Chefe', descricao: 'Cirurgias de alta complexidade' },
  { tier: 5, nivelMin: 70, slug: 'juiz_federal', nome: '🏛️ Juiz Federal', descricao: 'Julgar casos de grande impacto' },
  { tier: 5, nivelMin: 70, slug: 'socio_majoritario', nome: '👑 Sócio Majoritário', descricao: 'Comandar conselhos e holding' },
  { tier: 5, nivelMin: 70, slug: 'engenheiro_aeroespacial', nome: '🛸 Engenheiro Aeroespacial', descricao: 'Projetar foguetes e satélites' },
  { tier: 5, nivelMin: 70, slug: 'magnata_bilionario', nome: '🏆 Magnata Bilionário', descricao: 'Gerenciar império econômico' },
]);

function normalizarCargo(valor = '') {
  return String(valor)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const FAIXAS_SALARIAIS_LEGADAS = Object.freeze({
  1: Object.freeze({ minimo: 400, maximo: 800 }),
  2: Object.freeze({ minimo: 1500, maximo: 3000 }),
  3: Object.freeze({ minimo: 4500, maximo: 8500 }),
  4: Object.freeze({ minimo: 10000, maximo: 18000 }),
  5: Object.freeze({ minimo: 22000, maximo: 45000 }),
});

const CARGOS_POR_SLUG = new Map(CARGOS_BASE.map(cargo => [cargo.slug, cargo]));
const CARGOS_POR_NOME = new Map(
  CARGOS_BASE.map(cargo => [normalizarCargo(cargo.nome.replace(/^\p{Extended_Pictographic}+\s*/u, '')), cargo]),
);

function resolverCargo(valor) {
  const chave = normalizarCargo(valor);
  if (!chave) return null;
  return CARGOS_POR_SLUG.get(String(valor).trim().toLowerCase()) || CARGOS_POR_NOME.get(chave) || null;
}

function listarCargosPorNivel(nivel = 1) {
  const atual = Math.max(1, Math.floor(Number(nivel) || 1));
  return CARGOS_BASE.filter(cargo => cargo.nivelMin <= atual);
}

function obterSalarioMedioLegado(slug) {
  const cargo = resolverCargo(slug);
  if (!cargo) return 0;
  const faixa = FAIXAS_SALARIAIS_LEGADAS[cargo.tier];
  if (!faixa) return 0;
  return Math.floor((faixa.minimo + faixa.maximo) / 2);
}

function agruparCargos() {
  return [1, 2, 3, 4, 5].map(tier => ({
    tier,
    nivelMin: CARGOS_BASE.find(cargo => cargo.tier === tier)?.nivelMin || 1,
    cargos: CARGOS_BASE.filter(cargo => cargo.tier === tier),
  }));
}

module.exports = {
  CARGOS_BASE,
  FAIXAS_SALARIAIS_LEGADAS,
  normalizarCargo,
  resolverCargo,
  obterSalarioMedioLegado,
  listarCargosPorNivel,
  agruparCargos,
};
