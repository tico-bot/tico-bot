# Tico Família — Fase 3: fundação de dados

**Estado:** concluída para a estrutura de dados existente; nenhuma migração de schema foi necessária nesta fase.
**Escopo deste registo:** centralização inicial das consultas dos modelos Filho e AdocaoSolicitacao, sem migração ou alteração de schema.
**Regra operacional:** nenhum comando do Router foi alterado e nenhuma escrita foi executada no MongoDB.

## 1. Modelos preservados

A fundação parte dos modelos existentes, não de modelos paralelos:

- `src/models/relationships/Filho.js`
- `src/models/relationships/AdocaoSolicitacao.js`
- `src/models/relationships/Relacionamento.js`
- `src/models/accounts/Usuario.js`
- `src/models/groups/CarteiraGrupo.js`

As fachadas `src/models/Filho.js`, `src/models/AdocaoSolicitacao.js`, `src/models/Relacionamento.js`, `src/models/Usuario.js` e `src/models/CarteiraGrupo.js` continuam a ser pontos de compatibilidade existentes.

Nenhum schema, nome de colecção, identificador ou índice foi alterado nesta etapa.

## 2. Índices e garantias existentes

### `Filho`

- Índice de consulta composto: `{ idGrupo: 1, jidA: 1, jidB: 1 }`.
- Índice único parcial por `adocaoSolicitacaoId`, quando o campo é ObjectId.
- Índice único parcial por `{ idGrupo, adotadoUsuarioId }`, quando existe uma identidade de pessoa adoptada.
- Virtual `idade`: usa a regra actual de sete dias reais por ano. O Tico Família deve consumir esse virtual, não manter uma segunda conta.

### `AdocaoSolicitacao`

- `codigo` único.
- Índice de procura por grupo, solicitante, parceiro e estado.
- Índice único parcial `{ idGrupo, chaveCasal }` para estados `pendente` e `processando`.
- Índice por estado e expiração.

### `Relacionamento`

- Índice único composto por grupo e par de participantes. A fonte de estado activa continua a envolver o model persistido e o Map mantido pelo subsistema de relacionamentos.

Os índices existentes permanecem como parte das regras de integridade. Não foram recriados nem removidos.

## 3. Repositórios introduzidos

A camada inicial está em `src/repositories/familia/`.

| Módulo | Operações centralizadas |
|---|---|
| `filtros.js` | Construção de filtros por par/responsável, sempre limitados a `idGrupo`. Usa o normalizador central de identidade. |
| `filho.repository.js` | Listar por responsável/par, contar por par, localizar filho doente, pessoa adoptada, filho por ID/pedido e criar documento. |
| `adocao.repository.js` | Listar consentimentos pendentes, procurar pedido activo do casal, procurar por ID, criar pedido e efectuar transição de estado condicional. |
| `index.js` | Fachada de importação dos repositórios. |

Não foi criado `familia.repository.js`: ainda não há entidade agregada persistida de núcleo familiar, e os acessos actuais ficam cobertos pelos dois repositórios existentes. A necessidade será reavaliada se surgir uma operação multi-modelo coesa ou se a decisão sobre capacidade familiar justificar uma entidade agregada.

## 4. Garantias introduzidas na fronteira de dados

1. Consultas do domínio familiar exigem um `idGrupo` válido.
2. Consultas por responsável/par sem identidades suficientes retornam vazio/nulo/zero e não abrem uma query ampla.
3. Consultas por pessoa adoptada, filho e pedido incluem o grupo.
4. A listagem de consentimentos é restrita a `status: processando` e `aguardandoAdotado: true`, ordenada pela criação.
5. A alteração de estado de uma adoção exige grupo, ID do pedido e estado esperado no filtro de uma única operação `findOneAndUpdate`.
6. O estado novo precisa pertencer ao enum do model e os campos adicionais da transição passam por uma allowlist.
7. A normalização e expansão PN/LID continuam no Tico Identity; os repositórios não inferem equivalências a partir dos dígitos.

As transições condicionais tornam uma actualização de um único documento atómica no MongoDB. Isso **não** significa que o nascimento, a criação do filho, a licença parental e a carteira já constituam uma operação multi-documento atómica.

## 5. Ausência de migração nesta etapa

Não foi adicionado o campo `lastNeedsUpdate` nem outro timestamp de catch-up. A Fase 7 precisará dessa decisão porque o ciclo actual depende de intervalo em memória e não recupera todo o tempo offline.

Antes de qualquer migração será necessário:
- definir o instante-base dos documentos antigos;
- evitar decaimento retroactivo arbitrário;
- preparar script dry-run com contagem e amostras;
- gerar relatório antes/depois;
- definir reversão;
- testar com cópia controlada dos dados.

Também não foi introduzida uma colecção `NucleoFamiliar`. O limite concorrente de três filhos ainda precisa de um mecanismo comprovado; a decisão pode depender da capacidade real do MongoDB para transacções e da necessidade de reserva persistente.

## 6. Transacções e carteira — ainda não validadas

Não foi aberta sessão nem executada escrita numa base de dados real. A topologia/configuração do MongoDB em uso não foi validada nesta etapa.

Antes de reconstruir o tratamento pago, será necessário confirmar:
- se o ambiente oferece transacções multi-documento;
- qual API central de carteira deve ser utilizada;
- se os 300 do remédio são Gold ou Prata (o handler antigo debita `gold`, mas apresenta o valor como “prata”);
- como compensar falha sem criar ou creditar saldo indevidamente.

Não usar `CarteiraGrupo.findOneAndUpdate` directamente no novo handler. A compra será tratada na fase de saúde, após resolver esta ambiguidade.

## 7. Validação da Fase 3

- Repositórios de Filho e AdocaoSolicitacao criados e cobertos por testes.
- Filtros de consulta exigem grupo e identidades; a camada de persistência não faz expansão PN/LID própria.
- Testes de core, repositórios e regressões antigas de família/adoção: **41/41 aprovados** na bateria mais recente.
- Os testes dos repositórios usam models falsos/queries controladas; provam filtros, escopo e construção das operações, não substituem integração com MongoDB real.
- Nenhuma migração, alteração de índices ou escrita real foi executada.
- A topologia do MongoDB e a capacidade transaccional serão verificadas antes da primeira operação que dependa de transacção multi-documento.
- O catch-up do ciclo de vida e qualquer campo novo ficam planeados para a Fase 7, com dry-run e plano de reversão.

A Fase 3 está concluída sem alterar schemas: a base existente foi preservada, e as mudanças futuras de schema foram explicitamente adiadas para quando houver necessidade confirmada.

**Próximo trabalho:** avançar na Fase 4, aprofundando a identidade e o núcleo familiar; o serviço inicial permanece sem ligação aos comandos públicos.
