# Tico CLT

## Finalidade

O Tico CLT é o domínio de trabalho e emprego do Tico Bot. Ele organiza vínculos entre empresas e participantes, propostas de contratação, contratos, jornada, pagamentos e histórico financeiro.

O sistema é uma simulação de jogo inspirada em conceitos da CLT brasileira. Não é um sistema jurídico, contábil ou de folha real, nem substitui obrigações legais de empregadores.

## Arquitetura

| Camada | Responsabilidade |
|---|---|
| `src/config/trabalho/` | Regras do domínio, taxa de abertura, catálogo de 35 profissões e faixas salariais históricas |
| `src/models/trabalho/` | Empresas, propostas, contratos, lançamentos, afastamentos e benefícios |
| `src/repositories/trabalho/` | Consultas e alterações persistidas, com filtros por grupo e identidade |
| `src/services/trabalho/` | Regras de negócio, contratos, identidade, encerramento, jornada, folha, férias, 13.º salário e benefícios |
| `src/handlers/trabalho/` | Comandos e apresentação das respostas |
| `src/handlers/menus/trabalho.js` | Menu de comandos no formatador oficial |
| `src/router.js` | Encaminhamento dos comandos públicos |

A identidade PN/LID usa a camada central de identidade. O saldo pessoal continua na carteira do Tico. As taxas de abertura são arrecadadas pela economia central e distribuídas entre os fundos do Tesouro do grupo. O IRPF-Tico e os créditos pessoais também passam pela economia central. O Tico CLT mantém o caixa empresarial e o seu ledger próprios.

**Independência do Modo República:** criar empresas, contratar, registar ponto, receber salário, solicitar férias e gerir benefícios do CLT não exige `/republica on`. Com a República desligada, o CLT continua a funcionar e a liquidar os pagamentos sem tributação política de renda. A taxa fixa de abertura continua a ser arrecadada no Tesouro, mas essa operação não activa `republicaAtivo`, não abre eleições e não liga o governo. Quando um administrador activar `/republica on`, as regras fiscais e políticas da República passam a valer conforme a sua configuração. As licenças parentais continuam a ser política social da República; o CLT apenas respeita registos que existam.

## Comandos

### Empresas

| Comando | Efeito |
|---|---|
| `/empresa criar <nome>` | Cria a empresa do participante no grupo |
| `/empresa` | Mostra caixa, reserva salarial e saldo livre |
| `/empresa add <valor>` | Transfere Pratas pessoais para o caixa empresarial |
| `/empresa saque <valor>` | Retira somente o saldo que não está reservado para salários |
| `/empresa equipe` | Lista os contratos ativos da empresa |
| `/empresa propostas` | Lista propostas pendentes enviadas pela empresa |
| `/empresa extrato` | Exibe o extrato financeiro da empresa |
| `/empresa ferias` | Lista pedidos de férias da equipe |
| `/empresa ferias sim` ou `nao` (respondendo à mensagem do pedido) | Decide um pedido de férias |
| `/empresa 13` | Lista parcelas de 13.º salário prontas ou proporcionais pendentes |
| `/empresa 13 @pessoa` ou respondendo à mensagem do funcionário | Liquida o 13.º salário de um funcionário ou ex-funcionário |
| `/empresa ben add @pessoa | categoria | valor` | Configura um benefício recorrente |
| `/empresa ben` | Lista benefícios ativos da equipe |
| `/empresa ben rm @pessoa | categoria` | Encerra um benefício recorrente |
| `/empresa ben pagar @pessoa` | Liquida benefícios vencidos pendentes de um ex-funcionário |

Cada participante pode possuir uma empresa ativa por grupo. O nome também é único dentro do grupo. A abertura custa **2.500 Pratas**, cobradas uma única vez da carteira pessoal e encaminhadas ao Tesouro do grupo. Essa taxa não compõe o caixa da empresa; o saldo inicial permanece em zero.

### Empresas do sistema (empregadores automáticos)

O Tico CLT disponibiliza cinco empresas predefinidas por grupo: Atacadão, Assaí Atacadista, McDonald's, Americanas e Havan. São empregadores fictícios dentro da simulação, com nomes usados como referências humorísticas; não representam parceria, patrocínio, contratação ou vínculo com as marcas reais.

Cada empresa oferece quatro funções fixas, totalizando vinte vagas. O catálogo e os salários por turno ficam centralizados em `src/config/trabalho/empresas-sistema.js`. Os códigos são estáveis (por exemplo, `ATC-REP` para Repositor no Atacadão).

| Comando | Efeito |
|---|---|
| `/empregos` | Lista as cinco empresas do sistema e suas vagas |
| `/candidatar <código>` | Inicia a seleção automática para uma vaga do catálogo |
| `/vagas` | Consulta propostas manuais recebidas de empresas criadas por usuários |

A seleção automática dura **2 minutos**. Ao fim do prazo, o Tico aprova ou recusa a candidatura e envia o resultado ao grupo, mencionando o candidato. A chance de aprovação diminui progressivamente conforme aumenta o salário: a referência vai de 90% nas vagas de 600 Pratas/turno até 10% nas vagas de 10.000 Pratas/turno. Não é necessário responder com `/vaga sim` ou `/vaga nao` nesse processo. As candidaturas ficam persistidas e são processadas pelo agendador mesmo após uma reconexão do bot.

Quando aprovado, o candidato recebe imediatamente um contrato Tico CLT normal e pode registrar os turnos com `/work`. Os salários, férias e 13.º dessas empresas são pagos pela folha interna do sistema, sem exigir aportes ou caixa de um usuário. Os pagamentos continuam identificados no ledger com a origem `sistema`, e passam pela contribuição de 5% ao Fundo Bolsa Tico e pela economia central.

Nas empresas automáticas, pedidos de férias são aprovados pelo próprio sistema quando cumprem as regras de saldo, afastamento e transação. Benefícios recorrentes adicionais não são configurados nelas. Empresas criadas por usuários continuam a exigir caixa suficiente, reserva salarial e administração pelo proprietário.

### Contratação

| Comando | Efeito |
|---|---|
| `/cargos` | Lista as 35 profissões e os cinco níveis |
| `/cargos <nível>` | Mostra as profissões daquele nível |
| `/vaga @pessoa | Cargo | Salário | Mensagem` | Envia uma proposta a um participante |
| `/vagas` | Lista as propostas recebidas |
| `/vaga sim` respondendo à proposta | Aceita uma proposta ainda válida |
| `/vaga nao` respondendo à proposta | Recusa uma proposta ainda válida |

As propostas manuais enviadas por empresas criadas por usuários têm validade de **15 minutos**. O prazo é contado a partir do envio; depois dele, a oferta expira e não pode mais ser aceita.

Cargos do catálogo são normalizados para o nome oficial. Cargos personalizados são aceites. O salário é definido pelo proprietário da empresa na proposta, dentro dos limites configurados.

### Funcionário

| Comando | Efeito |
|---|---|
| `/contrato` | Consulta vínculo, cargo, salário, admissão, jornada e saldo de férias |
| `/ferias` | Consulta o saldo e a última solicitação de férias |
| `/ferias pedir <dias>` | Solicita entre 1 e 30 dias à empresa |
| `/ben` | Consulta benefícios ativos e o acumulado do 13.º salário |
| `/work` | Registra um turno e processa o pagamento |
| `/folha` ou `/holerite` | Consulta os últimos dez pagamentos individuais |
| `/demissao` | Encerra voluntariamente o contrato |

O proprietário usa `/empresa demitir @pessoa` para encerrar um contrato. `/demissao` encerra voluntariamente o contrato do próprio funcionário. O antigo `/demitirfuncionario` continua como alias.

Aliases antigos continuam funcionando por compatibilidade, mas o menu `/clt` apresenta apenas os comandos curtos. Propostas manuais de empresas de usuários e pedidos de férias são respondidos citando a mensagem específica do Tico; as candidaturas automáticas do catálogo do sistema não exigem resposta. Os códigos continuam no banco apenas como identificadores internos.

## Regras de jornada

- Expediente comercial: 08:00–23:00, no fuso de Brasília.
- Intervalo entre turnos: 40 minutos de tempo comercial.
- Períodos noturnos fora do expediente não acumulam atraso.
- Tolerância após o intervalo: 30 minutos.
- O desconto por atraso é proporcional ao salário por turno, calculado sobre o valor bruto e limitado à tolerância.
- Atraso igual ou superior à tolerância encerra o contrato por justa causa na simulação.

## Férias e afastamentos

- A cada 30 turnos concluídos, o contrato acumula 1 dia de férias.
- O funcionário solicita de 1 a 30 dias com `/ferias pedir <dias>`.
- O pedido fica pendente por até sete dias. O código permanece interno e não precisa ser digitado.
- O proprietário consulta pedidos com `/empresa ferias`. O Tico envia cada pedido em uma mensagem separada; o proprietário responde à mensagem com `/empresa ferias sim` ou `/empresa ferias nao`.
- A aprovação só ocorre se o contrato continuar ativo, não houver licença parental simultânea e a empresa tiver saldo livre suficiente.
- Cada dia de férias usa o salário por turno como referência diária nesta simulação. O valor bruto total é pago antecipadamente, passa pela tributação da economia central e entra no extrato empresarial e no holerite.
- A aprovação consome o saldo de dias e o pagamento dentro de uma única transação. Sem suporte a transações ou sem caixa livre, o pedido não é aprovado e o saldo não é consumido.
- O `/work` fica bloqueado durante as férias e a licença parental. O primeiro ponto após o retorno regulariza o relógio da jornada, sem transformar o afastamento em atraso.

A licença parental preexistente permanece no domínio da República: é financiada pelo fundo social e não consome o caixa da empresa. O Tico CLT apenas respeita o bloqueio de jornada e regulariza o retorno.

## 13.º salário e benefícios recorrentes

- A simulação considera 360 turnos concluídos como um ano de trabalho (12 períodos de 30 turnos).
- Cada turno bem-sucedido acumula sua remuneração bruta na base do 13.º salário. Ao completar 360 turnos, o valor de referência é `base acumulada / 12`, pago automaticamente junto ao turno.
- Se a empresa não tiver saldo livre suficiente, o valor permanece acumulado; novos turnos tentam liquidá-lo novamente. O proprietário também pode consultar e liquidar pendências com `/empresa 13` e `/empresa 13 @pessoa` ou respondendo à mensagem do funcionário.
- Quando o contrato termina antes dos 360 turnos, o ex-funcionário mantém direito, nesta simulação, ao valor proporcional já acumulado (`base acumulada / 12`), que pode ser liquidado pelo mesmo comando da empresa.
- O único benefício recorrente disponível é alimentacao (Vale-alimentação), pois a Loja do Tico já possui catálogo e compra de alimentos. Transporte, saúde, moradia e benefício personalizado ficam fora do catálogo até existirem serviços próprios.
- O vale-alimentação é pago a cada 30 turnos concluídos, começando 30 turnos após o cadastro. O pagamento usa o caixa livre da empresa, passa pela tributação da economia central e aparece no extrato e no holerite. O crédito entra na carteira comum em Pratas e pode ser usado nas compras da Loja; ainda não existe carteira de saldo restrito por categoria.
- Se faltar caixa no vencimento, o benefício fica pendente e é tentado novamente nos turnos seguintes; não há débito parcial. Na rescisão, ciclos futuros são encerrados e parcelas vencidas ainda não pagas ficam suspensas para liquidação final com `/empresa ben pagar @pessoa`.
- `/ben` mostra o saldo do 13.º salário e os benefícios do contrato; `/empresa ben` mostra o quadro da empresa.

Essas regras são parâmetros do jogo Tico CLT, não cálculo jurídico ou tributário real. O tratamento fiscal dos benefícios é simplificado pela economia interna do bot.

## Bolsa Tico (benefício social)

O Bolsa Tico fica disponível no domínio de comandos do Tico CLT, mas não é pago pelo caixa de uma empresa. Ele utiliza o fundo social próprio já existente no Tesouro do grupo e funciona mesmo quando republicaAtivo está desligado. A activação do Bolsa Tico não liga eleições, governo, impostos nem qualquer outra função política.

| Comando | Efeito |
|---|---|
| /bolsa solicitar | Regista a composição familiar no programa |
| /bolsa status | Consulta a situação e o valor diário previsto |

O comando antigo /republica bolsa solicitar e a consulta de estado permanecem como aliases de compatibilidade, mas também não exigem que a República esteja activa.

A elegibilidade é apurada diariamente com a média de rendimentos brutos dos últimos sete dias, dividida pelo número de adultos e dependentes registados. A fonte é o histórico de rendimentos da República quando existe; com a República desligada, são consultados os lançamentos de salário, férias, 13.º e benefícios da folha CLT, além do histórico salarial do emprego antigo. O mesmo salário não é somado duas vezes quando já consta no histórico da República.

O valor diário previsto é composto por:
- 200 Pratas de base familiar;
- mais 100 Pratas por dependente com menos de 7 anos;
- mais 50 Pratas por dependente dos 7 aos 17 anos;
- limite máximo de 600 Pratas por família.

A renda per capita diária até 1.000 Pratas mantém o valor integral. Acima desse limite e até 1.250 Pratas, aplica-se a regra de protecção com pagamento de 50% durante o período registado. Acima de 1.250 Pratas, o benefício é suspenso por renda acima do limite.

**Financiamento adicional por folha CLT:** cada pagamento de salário regular por turno retém uma contribuição de **5%** do salário após o desconto por atraso, com arredondamento para baixo em Pratas inteiras. O valor é creditado integralmente no Fundo Bolsa Tico (campo interno tesouro.bolsaFamilia), sem passar pela divisão geral de receitas do Tesouro. A retenção é independente do Modo República e continua activa quando ele está desligado; o IRPF político continua a seguir a regra própria de activação da República. A contribuição é descontada do funcionário, não representa um débito adicional ao caixa da empresa. A regra incide sobre o salário normal por turno, não sobre pagamentos de férias, 13.º salário ou benefícios recorrentes.

Os pagamentos são diários, sujeitos a saldo disponível no Fundo Bolsa Tico. Quando o fundo não tem recursos, o pagamento fica pendente e é tentado novamente no ciclo seguinte. A família continua sujeita à regra de um único cadastro activo por agregado familiar e à utilização da carteira interna em Pratas.

Os cadastros e o saldo histórico do fundo foram preservados: o novo nome é apresentado ao utilizador, enquanto os identificadores internos antigos da colecção e do fundo continuam a ser lidos para evitar perda ou duplicação de dados.

## Caixa e reserva salarial

O campo `saldo` representa o caixa total da empresa. O campo `folhaReservada` é a parte comprometida com salários contratados.

O saldo livre é:

`saldo livre = saldo - folhaReservada`

Uma proposta só pode ser aceite quando o caixa permite reservar o salário daquele contrato. A reserva é criada atomicamente na aceitação.

Ao registrar um turno:
1. Se o contrato não possui uma reserva ativa para o ciclo, o serviço tenta recompor a reserva pelo caixa livre.
2. O pagamento consome a reserva bruta do contrato.
3. O caixa empresarial é debitado pelo salário após desconto de atraso.
4. A contribuição de 5% é retida do funcionário sobre essa base e creditada integralmente no Fundo Bolsa Tico.
5. A economia central calcula o IRPF (quando o Modo República estiver activo) e credita o restante ao funcionário.
6. O ledger recebe um lançamento com bruto, desconto por atraso, contribuição ao Bolsa Tico, imposto e líquido.

A contribuição social e o crédito salarial são liquidados na mesma transação do turno. Se qualquer etapa falhar, o pagamento inteiro é revertido. O identificador único do turno impede que a mesma contribuição seja arrecadada duas vezes.

O saque não pode consumir valores reservados. Demissão, pedido de demissão e justa causa liberam a reserva ainda ativa. Operações de folha exigem transação MongoDB; se o ambiente não suportar transações, o pagamento é interrompido para evitar lançamentos parciais.

## Persistência e auditoria

Coleções dedicadas:
- `ticoempresas`
- `ticopropostastrabalho`
- `ticocontratostrabalho`
- `ticoempresalancamentos`
- `ticoafastamentostrabalho`
- `ticobeneficiostrabalho`

Os lançamentos usam `requestId` único para impedir a liquidação duplicada do mesmo turno. As consultas de propostas, contratos e pagamentos são limitadas ao grupo do comando e aos aliases de identidade autorizados.

## Compatibilidade e dados antigos

O emprego antigo armazenado em `CarteiraGrupo` permanece preservado. Ele não é convertido automaticamente em contrato Tico CLT: o antigo formato não contém empresa, aceite de proposta, caixa empresarial ou reserva de folha.

Quando um participante sem contrato consulta `/contrato`, o handler pode mostrar o cargo antigo como registro histórico, deixando claro que ele não é um vínculo CLT ativo. Os novos pagamentos são consultados a partir do ledger do Tico CLT.

As licenças parentais também reconhecem contratos novos, mantendo uma leitura temporária dos registros antigos durante a transição.

## Escopo ainda não implementado

As seguintes funções fazem parte do plano de evolução e não devem ser apresentadas como concluídas:
- horas extras e escalas configuráveis;
- promoções automatizadas e histórico formal de alterações salariais;
- manutenção administrativa e encerramento definitivo de empresas;
- migração assistida dos registros de carreira antigos.

## Verificação

Testes do domínio ficam em:
- `tests/config/trabalho/`
- `tests/models/trabalho/`
- `tests/repositories/trabalho/`
- `tests/services/trabalho/`

A suíte atual cobre catálogo, modelos, reserva, folha, desconto por atraso, identidade PN/LID, propostas, contratos, desligamentos, férias remuneradas, afastamentos, 13.º salário integral e proporcional, benefícios recorrentes, pendências por falta de caixa e folha individual.
