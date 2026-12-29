'use strict';

const { fold } = require('../../utils/formatting/text-search');

// Catálogo inicial de Tico Creatures.
// Catálogo visual 1.0: IDs e regras originais preservados; ativação e balanceamento de produção permanecem condicionados ao piloto.
// Este módulo é estático: não acede ao MongoDB, WhatsApp ou ao Tico Pets.

const VERSAO_CATALOGO = '1.0';
const ORCAMENTO_ATRIBUTOS = 200;

const AFINIDADES = Object.freeze([
  'Chama',
  'Maré',
  'Flora',
  'Pulso',
  'Sombra',
  'Rocha',
]);

const RARIDADES = Object.freeze([
  'Comum',
  'Incomum',
  'Raro',
  'Singular',
]);

const HABITATS = congelarProfundamente([
  { habitatId: 'campos-de-braseiro', nome: 'Campos de Braseiro' },
  { habitatId: 'delta-das-conchas', nome: 'Delta das Conchas' },
  { habitatId: 'bosque-de-raizes', nome: 'Bosque de Raízes' },
  { habitatId: 'serra-dos-estalos', nome: 'Serra dos Estalos' },
  { habitatId: 'vale-da-neblina', nome: 'Vale da Neblina' },
  { habitatId: 'grutas-de-geodo', nome: 'Grutas de Geodo' },
  { habitatId: 'ruinas-do-eco', nome: 'Ruínas do Eco' },
]);

const ESPECIES = [
  {
    speciesId: 'tc_chama_cendril',
    catalogNumber: 1,
    name: 'Cendril',
    affinity: 'Chama',
    rarity: 'Comum',
    habitatIds: ['campos-de-braseiro'],
    visualConcept: 'Pequeno lagarto quadrúpede com placas escuras semelhantes a carvão e uma crista de brasas.',
    behavior: 'Curioso e territorial apenas quando protege o próprio abrigo; costuma aquecer pedras ao sol.',
    role: 'Atacante equilibrado, com boa capacidade de pressão inicial.',
    baseStats: { vigor: 50, attack: 65, defense: 40, agility: 45 },
    signatureAbility: {
      abilityId: 'ability_cendril_brasa_guardada',
      name: 'Brasa Guardada',
      concept: 'Concentra calor antes de libertar um ataque mais intenso.',
    },
    assetKey: 'tc_chama_cendril.png',
  },
  {
    speciesId: 'tc_chama_fulgorim',
    catalogNumber: 2,
    name: 'Fulgorim',
    affinity: 'Chama',
    rarity: 'Incomum',
    habitatIds: ['campos-de-braseiro'],
    visualConcept: 'Criatura alada semelhante a uma mariposa, com asas translúcidas e pó luminoso semelhante a cinza incandescente.',
    behavior: 'Evita confrontos diretos e deixa rastos luminosos durante deslocamentos curtos.',
    role: 'Atacante ágil, mas fisicamente vulnerável.',
    baseStats: { vigor: 40, attack: 60, defense: 35, agility: 65 },
    signatureAbility: {
      abilityId: 'ability_fulgorim_po_de_cinza',
      name: 'Pó de Cinza',
      concept: 'Espalha partículas quentes que dificultam a ação adversária.',
    },
    assetKey: 'tc_chama_fulgorim.png',
  },
  {
    speciesId: 'tc_mare_lutrim',
    catalogNumber: 3,
    name: 'Lutrim',
    affinity: 'Maré',
    rarity: 'Comum',
    habitatIds: ['delta-das-conchas'],
    visualConcept: 'Pequeno mamífero aquático de corpo alongado, patas palmadas e cauda que forma ondas circulares ao nadar.',
    behavior: 'Sociável, brincalhão e observador; costuma guardar pequenos objetos encontrados na água.',
    role: 'Criatura equilibrada, com boa adaptação e recuperação.',
    baseStats: { vigor: 55, attack: 45, defense: 45, agility: 55 },
    signatureAbility: {
      abilityId: 'ability_lutrim_correnteza',
      name: 'Correnteza',
      concept: 'Usa o fluxo ao redor para reposicionar-se e responder.',
    },
    assetKey: 'tc_mare_lutrim.png',
  },
  {
    speciesId: 'tc_mare_nacoral',
    catalogNumber: 4,
    name: 'Nacoral',
    affinity: 'Maré',
    rarity: 'Incomum',
    habitatIds: ['delta-das-conchas'],
    visualConcept: 'Pequeno crustáceo de concha coralina, com marcas que mudam suavemente conforme a corrente de água.',
    behavior: 'Cauteloso e paciente; prefere observar antes de se aproximar.',
    role: 'Defensor resistente, com ferramentas de proteção.',
    baseStats: { vigor: 65, attack: 40, defense: 65, agility: 30 },
    signatureAbility: {
      abilityId: 'ability_nacoral_concha_de_mare',
      name: 'Concha de Maré',
      concept: 'Fecha a carapaça e reduz o impacto de uma ameaça.',
    },
    assetKey: 'tc_mare_nacoral.png',
  },
  {
    speciesId: 'tc_flora_brotillo',
    catalogNumber: 5,
    name: 'Brotillo',
    affinity: 'Flora',
    rarity: 'Comum',
    habitatIds: ['bosque-de-raizes'],
    visualConcept: 'Pequeno quadrúpede de orelhas largas, com um broto vivo entre as orelhas e raízes finas nas patas.',
    behavior: 'Gentil e cooperativo; aproxima-se de áreas onde o solo está fértil.',
    role: 'Suporte equilibrado, com potencial de recuperação.',
    baseStats: { vigor: 55, attack: 45, defense: 55, agility: 45 },
    signatureAbility: {
      abilityId: 'ability_brotillo_broto_curativo',
      name: 'Broto Curativo',
      concept: 'Estimula o crescimento vegetal para oferecer suporte.',
    },
    assetKey: 'tc_flora_brotillo.png',
  },
  {
    speciesId: 'tc_flora_musgato',
    catalogNumber: 6,
    name: 'Musgato',
    affinity: 'Flora',
    rarity: 'Raro',
    habitatIds: ['bosque-de-raizes'],
    visualConcept: 'Criatura felina de cauda espessa coberta por musgo, pequenas folhas e flores sazonais.',
    behavior: 'Discreto e independente; permanece próximo de árvores antigas e evita áreas degradadas.',
    role: 'Controlador versátil, com equilíbrio entre resistência e agilidade.',
    baseStats: { vigor: 50, attack: 45, defense: 50, agility: 55 },
    signatureAbility: {
      abilityId: 'ability_musgato_veu_de_esporos',
      name: 'Véu de Esporos',
      concept: 'Cria uma nuvem natural que altera o ritmo do confronto.',
    },
    assetKey: 'tc_flora_musgato.png',
  },
  {
    speciesId: 'tc_pulso_zuneco',
    catalogNumber: 7,
    name: 'Zuneco',
    affinity: 'Pulso',
    rarity: 'Comum',
    habitatIds: ['serra-dos-estalos'],
    visualConcept: 'Pequeno roedor de orelhas compridas, com linhas luminosas que percorrem as patas quando corre.',
    behavior: 'Inquieto e sociável; comunica-se por pequenos estalos e movimentos rápidos.',
    role: 'Especialista em velocidade e iniciativa.',
    baseStats: { vigor: 40, attack: 50, defense: 35, agility: 75 },
    signatureAbility: {
      abilityId: 'ability_zuneco_estalo_rapido',
      name: 'Estalo Rápido',
      concept: 'Acumula impulso para agir antes do adversário.',
    },
    assetKey: 'tc_pulso_zuneco.png',
  },
  {
    speciesId: 'tc_pulso_raiapisco',
    catalogNumber: 8,
    name: 'Raiapisco',
    affinity: 'Pulso',
    rarity: 'Incomum',
    habitatIds: ['serra-dos-estalos'],
    visualConcept: 'Pequeno réptil planador com membranas laterais e cauda que produz faíscas nas mudanças bruscas de direção.',
    behavior: 'Audacioso e territorial durante a alimentação; percorre grandes distâncias planando.',
    role: 'Atacante veloz com capacidade de reposicionamento.',
    baseStats: { vigor: 45, attack: 55, defense: 35, agility: 65 },
    signatureAbility: {
      abilityId: 'ability_raiapisco_salto_condutor',
      name: 'Salto Condutor',
      concept: 'Transforma movimento acumulado numa investida elétrica.',
    },
    assetKey: 'tc_pulso_raiapisco.png',
  },
  {
    speciesId: 'tc_sombra_nimbreu',
    catalogNumber: 9,
    name: 'Nimbreu',
    affinity: 'Sombra',
    rarity: 'Incomum',
    habitatIds: ['vale-da-neblina'],
    visualConcept: 'Pequena criatura de aparência felina e plumagem macia, com olhos claros que se destacam numa névoa baixa.',
    behavior: 'Silencioso e atento; aproxima-se de exploradores que não fazem movimentos bruscos.',
    role: 'Estrategista equilibrado, orientado a efeitos e leitura do adversário.',
    baseStats: { vigor: 50, attack: 50, defense: 40, agility: 60 },
    signatureAbility: {
      abilityId: 'ability_nimbreu_nevoa_silenciosa',
      name: 'Névoa Silenciosa',
      concept: 'Reduz a clareza das intenções e dificulta prever a próxima ação.',
    },
    assetKey: 'tc_sombra_nimbreu.png',
  },
  {
    speciesId: 'tc_sombra_umbravox',
    catalogNumber: 10,
    name: 'Umbravox',
    affinity: 'Sombra',
    rarity: 'Singular',
    habitatIds: ['ruinas-do-eco'],
    visualConcept: 'Criatura semelhante a uma raposa de pelo escuro, com marcas fosforescentes e cauda que se desfaz em partículas de névoa.',
    behavior: 'Extremamente reservado; aparece em condições pouco compreendidas e raramente permanece no mesmo local.',
    role: 'Estrategista ofensivo; a raridade não garante superioridade.',
    baseStats: { vigor: 45, attack: 65, defense: 35, agility: 55 },
    signatureAbility: {
      abilityId: 'ability_umbravox_eco_velado',
      name: 'Eco Velado',
      concept: 'Deixa uma manifestação ilusória que interfere na resposta adversária.',
    },
    assetKey: 'tc_sombra_umbravox.png',
  },
  {
    speciesId: 'tc_rocha_pedrux',
    catalogNumber: 11,
    name: 'Pedrux',
    affinity: 'Rocha',
    rarity: 'Comum',
    habitatIds: ['grutas-de-geodo'],
    visualConcept: 'Pequeno animal semelhante a um tatu, com placas arredondadas de pedra lisa e focinho curto.',
    behavior: 'Paciente e trabalhador; escava pequenos abrigos e recolhe pedras que considera interessantes.',
    role: 'Defensor acessível, resistente e previsível.',
    baseStats: { vigor: 70, attack: 35, defense: 65, agility: 30 },
    signatureAbility: {
      abilityId: 'ability_pedrux_carapaca_compacta',
      name: 'Carapaça Compacta',
      concept: 'Concentra a estrutura das placas para suportar impacto.',
    },
    assetKey: 'tc_rocha_pedrux.png',
  },
  {
    speciesId: 'tc_rocha_geodino',
    catalogNumber: 12,
    name: 'Geodino',
    affinity: 'Rocha',
    rarity: 'Raro',
    habitatIds: ['grutas-de-geodo'],
    visualConcept: 'Pequeno besouro de carapaça geológica, com cristais opacos que refratam a luz em padrões geométricos.',
    behavior: 'Metódico e reservado; modifica o próprio abrigo com fragmentos minerais.',
    role: 'Defensor técnico, com potencial de preparar respostas.',
    baseStats: { vigor: 60, attack: 45, defense: 65, agility: 30 },
    signatureAbility: {
      abilityId: 'ability_geodino_nucleo_prismatico',
      name: 'Núcleo Prismático',
      concept: 'Distribui a energia recebida pela carapaça para estabilizar a defesa.',
    },
    assetKey: 'tc_rocha_geodino.png',
  },
];

function congelarProfundamente(valor) {
  if (!valor || typeof valor !== 'object' || Object.isFrozen(valor)) return valor;
  Object.freeze(valor);
  for (const chave of Object.keys(valor)) congelarProfundamente(valor[chave]);
  return valor;
}

const CATALOGO_ESPECIES = congelarProfundamente(ESPECIES);
const HABITAT_IDS = new Set(HABITATS.map(habitat => habitat.habitatId));

function validarCatalogo(especies = CATALOGO_ESPECIES) {
  const erros = [];
  const ids = new Set();
  const numeros = new Set();
  const habilidades = new Set();
  const assets = new Set();
  const contagemAfinidades = Object.fromEntries(AFINIDADES.map(item => [item, 0]));
  const contagemRaridades = Object.fromEntries(RARIDADES.map(item => [item, 0]));

  if (!Array.isArray(especies) || especies.length !== 12) {
    erros.push('O catálogo inicial deve conter exatamente 12 espécies.');
    return { valido: false, erros };
  }

  for (const especie of especies) {
    if (!especie || typeof especie !== 'object') {
      erros.push('Existe uma entrada de espécie inválida.');
      continue;
    }

    if (!/^[a-z0-9_]+$/u.test(especie.speciesId || '')) {
      erros.push('speciesId inválido: ' + String(especie.speciesId));
    } else if (ids.has(especie.speciesId)) {
      erros.push('speciesId duplicado: ' + especie.speciesId);
    } else {
      ids.add(especie.speciesId);
    }

    if (!Number.isInteger(especie.catalogNumber) || especie.catalogNumber < 1 || numeros.has(especie.catalogNumber)) {
      erros.push('Número de catálogo inválido ou duplicado em: ' + String(especie.name));
    } else {
      numeros.add(especie.catalogNumber);
    }

    if (especie.assetKey !== especie.speciesId + ".png" || assets.has(especie.assetKey)) {
      erros.push("Arte inválida ou duplicada em: " + especie.speciesId);
    } else assets.add(especie.assetKey);

    if (!especie.name || typeof especie.name !== 'string') {
      erros.push('Nome ausente em: ' + String(especie.speciesId));
    }

    if (!AFINIDADES.includes(especie.affinity)) {
      erros.push('Afinidade inválida em: ' + String(especie.name));
    } else {
      contagemAfinidades[especie.affinity]++;
    }

    if (!RARIDADES.includes(especie.rarity)) {
      erros.push('Raridade inválida em: ' + String(especie.name));
    } else {
      contagemRaridades[especie.rarity]++;
    }

    const stats = especie.baseStats || {};
    if (Object.keys(stats).some(chave => !['vigor', 'attack', 'defense', 'agility'].includes(chave))) {
      erros.push('Atributo desconhecido em: ' + String(especie.name));
    }
    const valores = [stats.vigor, stats.attack, stats.defense, stats.agility];
    if (!valores.every(valor => Number.isInteger(valor) && valor >= 30 && valor <= 75)) {
      erros.push('Atributos fora da faixa 30–75 em: ' + String(especie.name));
    }
    if (valores.every(Number.isInteger) && valores.reduce((total, valor) => total + valor, 0) !== ORCAMENTO_ATRIBUTOS) {
      erros.push('Orçamento de atributos diferente de 200 em: ' + String(especie.name));
    }

    if (!Array.isArray(especie.habitatIds) || !especie.habitatIds.length ||
        especie.habitatIds.some(habitatId => !HABITAT_IDS.has(habitatId))) {
      erros.push('Habitat ausente ou desconhecido em: ' + String(especie.name));
    }

    const habilidade = especie.signatureAbility;
    if (!habilidade?.abilityId || !/^[a-z0-9_]+$/u.test(habilidade.abilityId) || !habilidade?.name || !habilidade?.concept) {
      erros.push('Habilidade-assinatura incompleta ou com ID inválido em: ' + String(especie.name));
    } else if (habilidades.has(habilidade.abilityId)) {
      erros.push('ID de habilidade duplicado: ' + habilidade.abilityId);
    } else {
      habilidades.add(habilidade.abilityId);
    }
  }

  for (let numero = 1; numero <= 12; numero++) {
    if (!numeros.has(numero)) erros.push('Número de catálogo ausente: ' + numero);
  }

  for (const afinidade of AFINIDADES) {
    if (contagemAfinidades[afinidade] !== 2) {
      erros.push('A afinidade ' + afinidade + ' deve ter exatamente duas espécies.');
    }
  }

  const distribuicaoRaridade = { Comum: 5, Incomum: 4, Raro: 2, Singular: 1 };
  for (const raridade of RARIDADES) {
    if (contagemRaridades[raridade] !== distribuicaoRaridade[raridade]) {
      erros.push('Distribuição de raridade inesperada para: ' + raridade);
    }
  }

  return { valido: erros.length === 0, erros };
}

function obterEspeciePorId(speciesId) {
  return CATALOGO_ESPECIES.find(especie => especie.speciesId === speciesId) || null;
}

function obterEspeciePorNumero(catalogNumber) {
  return CATALOGO_ESPECIES.find(especie => especie.catalogNumber === Number(catalogNumber)) || null;
}

// Pesquisa compartilhada do bestiário e da coleção; não duplica catálogo.
function normalizarBusca(valor) {
  return fold(valor).trim();
}

function buscarEspecies(valor = '') {
  const termo = normalizarBusca(valor);
  if (!termo) return CATALOGO_ESPECIES;
  return CATALOGO_ESPECIES.filter(e => [
    e.name, e.affinity, e.rarity, e.speciesId, String(e.catalogNumber),
    ...e.habitatIds.map(id => HABITATS.find(h => h.habitatId === id)?.nome || id),
  ].some(v => normalizarBusca(v).includes(termo)));
}

function resolverEspecieExata(valor) {
  const termo = normalizarBusca(valor);
  if (/^\d{1,3}$/u.test(termo)) return obterEspeciePorNumero(Number(termo));
  return CATALOGO_ESPECIES.find(e => normalizarBusca(e.name) === termo || e.speciesId === termo) || null;
}

module.exports = {
  VERSAO_CATALOGO,
  normalizarBusca,
  buscarEspecies,
  resolverEspecieExata,
  ORCAMENTO_ATRIBUTOS,
  AFINIDADES,
  RARIDADES,
  HABITATS,
  CATALOGO_ESPECIES,
  validarCatalogo,
  obterEspeciePorId,
  obterEspeciePorNumero,
};
