'use strict';

const EMPRESAS_SISTEMA = Object.freeze([
  Object.freeze({
    codigo: 'atacadao',
    sigla: 'ATC',
    nome: 'Atacadão',
    descricao: 'A referência do meme do atacarejo: corredores, estoque e reposição sem fim.',
    vagas: Object.freeze([
      Object.freeze({ codigo: 'ATC-REP', cargo: 'Repositor', salarioPorTurno: 600, descricao: 'Abastecer gôndolas e organizar os corredores.' }),
      Object.freeze({ codigo: 'ATC-EST', cargo: 'Estoquista', salarioPorTurno: 650, descricao: 'Conferir mercadorias e manter o depósito em ordem.' }),
      Object.freeze({ codigo: 'ATC-CXA', cargo: 'Operador de caixa', salarioPorTurno: 700, descricao: 'Registrar compras e atender no caixa.' }),
      Object.freeze({ codigo: 'ATC-ACO', cargo: 'Açougueiro', salarioPorTurno: 2250, descricao: 'Preparar cortes e organizar o balcão de carnes.' }),
    ]),
  }),
  Object.freeze({
    codigo: 'assai',
    sigla: 'ASS',
    nome: 'Assaí Atacadista',
    descricao: 'Atacarejo de ritmo acelerado, com tarefas em várias áreas da loja.',
    vagas: Object.freeze([
      Object.freeze({ codigo: 'ASS-REP', cargo: 'Repositor', salarioPorTurno: 600, descricao: 'Manter as prateleiras abastecidas.' }),
      Object.freeze({ codigo: 'ASS-LOJ', cargo: 'Operador de loja', salarioPorTurno: 650, descricao: 'Atender clientes e apoiar diferentes setores.' }),
      Object.freeze({ codigo: 'ASS-CON', cargo: 'Conferente', salarioPorTurno: 1500, descricao: 'Conferir entradas, notas e quantidades de mercadorias.' }),
      Object.freeze({ codigo: 'ASS-CXA', cargo: 'Operador de caixa', salarioPorTurno: 700, descricao: 'Atender clientes e registrar compras.' }),
    ]),
  }),
  Object.freeze({
    codigo: 'mcdonalds',
    sigla: 'MCD',
    nome: "McDonald's",
    descricao: 'Fast-food em ritmo intenso: atendimento, cozinha e pedidos na correria.',
    vagas: Object.freeze([
      Object.freeze({ codigo: 'MCD-ATE', cargo: 'Atendente', salarioPorTurno: 600, descricao: 'Receber pedidos e atender clientes.' }),
      Object.freeze({ codigo: 'MCD-COZ', cargo: 'Operador de cozinha', salarioPorTurno: 700, descricao: 'Preparar pedidos e manter a cozinha organizada.' }),
      Object.freeze({ codigo: 'MCD-ENT', cargo: 'Entregador', salarioPorTurno: 750, descricao: 'Levar pedidos aos clientes com agilidade.' }),
      Object.freeze({ codigo: 'MCD-GER', cargo: 'Gerente', salarioPorTurno: 10000, descricao: 'Coordenar equipe, atendimento e operação da unidade.' }),
    ]),
  }),
  Object.freeze({
    codigo: 'americanas',
    sigla: 'AME',
    nome: 'Americanas',
    descricao: 'A loja em que, na brincadeira, todo mundo acaba fazendo um pouco de tudo.',
    vagas: Object.freeze([
      Object.freeze({ codigo: 'AME-LOJ', cargo: 'Operador de loja', salarioPorTurno: 600, descricao: 'Atender clientes e apoiar a rotina da loja.' }),
      Object.freeze({ codigo: 'AME-EST', cargo: 'Estoquista', salarioPorTurno: 650, descricao: 'Receber, conferir e organizar produtos.' }),
      Object.freeze({ codigo: 'AME-CXA', cargo: 'Operador de caixa', salarioPorTurno: 700, descricao: 'Registrar compras e auxiliar no atendimento.' }),
      Object.freeze({ codigo: 'AME-AUX', cargo: 'Auxiliar de estoque', salarioPorTurno: 600, descricao: 'Separar mercadorias e abastecer a área de vendas.' }),
    ]),
  }),
  Object.freeze({
    codigo: 'havan',
    sigla: 'HAV',
    nome: 'Havan',
    descricao: 'Loja gigante, vendas e estoque; o humor fica por conta do personagem dos memes.',
    vagas: Object.freeze([
      Object.freeze({ codigo: 'HAV-VEN', cargo: 'Vendedor', salarioPorTurno: 1500, descricao: 'Apresentar produtos e auxiliar nas vendas.' }),
      Object.freeze({ codigo: 'HAV-EST', cargo: 'Estoquista', salarioPorTurno: 650, descricao: 'Organizar o estoque e repor mercadorias.' }),
      Object.freeze({ codigo: 'HAV-CXA', cargo: 'Operador de caixa', salarioPorTurno: 700, descricao: 'Registrar vendas e atender clientes.' }),
      Object.freeze({ codigo: 'HAV-GER', cargo: 'Gerente', salarioPorTurno: 10000, descricao: 'Coordenar vendedores, estoque e operação da loja.' }),
    ]),
  }),
]);

const VAGAS_SISTEMA_POR_CODIGO = new Map(
  EMPRESAS_SISTEMA.flatMap(empresa => empresa.vagas.map(vaga => [
    vaga.codigo.toLowerCase(),
    Object.freeze({ ...vaga, empresaCodigo: empresa.codigo }),
  ])),
);

function obterEmpresaSistema(codigo) {
  const chave = String(codigo || '').trim().toLowerCase();
  return EMPRESAS_SISTEMA.find(empresa => empresa.codigo === chave || empresa.sigla.toLowerCase() === chave) || null;
}

function obterVagaSistema(codigo) {
  return VAGAS_SISTEMA_POR_CODIGO.get(String(codigo || '').trim().toLowerCase()) || null;
}

module.exports = {
  EMPRESAS_SISTEMA,
  obterEmpresaSistema,
  obterVagaSistema,
};
