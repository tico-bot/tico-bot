# Tico Família — arquitectura e contratos

**Estado:** Fase 2 — arquitectura e contratos definidos para orientar a implementação incremental.
**Documento complementar:** [01-especificacao-funcional.md](./01-especificacao-funcional.md).
**Princípio dominante:** reutilizar o Tico central antes de criar qualquer implementação nova.

## 1. Arquitectura-alvo

A arquitectura mantém as três camadas do planeamento original:

1. **Handlers** — contexto WhatsApp, parsing, validação superficial e apresentação.
2. **Services** — regras de negócio, orquestração e políticas do domínio familiar.
3. **Models / persistência** — documentos, validação de schema, índices e operações MongoDB.

Fluxo permitido:

```text
WhatsApp / Router
       |
Handlers Tico Família
       |
Services Tico Família
       |
Models existentes + APIs centrais injectadas
       |
MongoDB / Tico Identity / Relationships / Wallet / Scheduler
`

Direcção de dependências:
- Handler pode chamar service e formatador.
- Service não importa handler nem envia WhatsApp directamente.
- Model não importa handler, router ou service.
- Os serviços familiares usam modelos existentes e dependências centrais por API explícita.
- O ponto de composição liga adapters; não contém regras do domínio.
- Um módulo transversal existente é sempre preferido a uma cópia local.

## 2. Estrutura de pastas pretendida

```text
src/
├── handlers/
│   └── familia/
│       ├── index.js
│       ├── nascimento.js
│       ├── adocao.js
│       ├── consultas.js
│       ├── cuidados.js
│       └── mensagens/
│           ├── familia.js
│           ├── filho.js
│           └── adocao.js
├── services/
│   └── familia/
│       ├── index.js
│       ├── familia.service.js
│       ├── filho.service.js
│       ├── nascimento.service.js
│       ├── adocao.service.js
│       ├── guarda.service.js
│       ├── cuidados.service.js
│       ├── saude.service.js
│       ├── ciclo-vida.service.js
│       ├── consulta.service.js
│       └── scheduler.js
├── repositories/
│   └── familia/
│       ├── filho.repository.js
│       ├── adocao.repository.js
│       └── familia.repository.js
└── models/
    └── relationships/
        ├── Filho.js
        ├── AdocaoSolicitacao.js
        └── Relacionamento.js

tests/
├── handlers/familia/
├── services/familia/
├── repositories/familia/  (somente se a camada for criada)
└── integration/familia/   (quando houver MongoDB disponível)
`

A árvore é uma estrutura-alvo, não uma obrigação de criar todos os ficheiros. Repository só será criado quando houver consultas/actualizações reutilizadas ou complexidade de persistência que justifique a fronteira. Não criar módulos vazios ou camadas cerimoniais. Preferência por ficheiros abaixo de 400 linhas, sem dividir artificialmente código coeso.

## 3. Responsabilidade de cada componente

| Componente | Responsabilidade exclusiva |
|---|---|
| `familia.service` | Compor dados e vínculos para formar a visão de um núcleo/participante. |
| `filho.service` | Operações de domínio sobre filhos: criar, listar, obter, renomear e verificar propriedade/escopo. |
| `nascimento.service` | Elegibilidade, cooldown, capacidade e criação biológica idempotente. |
| `adocao.service` | Criar pedidos, validar intervenientes, controlar transições, expirar e concluir adoções. |
| `guarda.service` | Resolver o responsável elegível e alternância de guarda. |
| `cuidados.service` | Cooldown, actualização de necessidades e operação de cuidado. |
| `saude.service` | Critérios de doença, cura, custo e consistência do tratamento. |
| `ciclo-vida.service` | Calcular ciclos decorridos, envelhecimento e catch-up de atributos. |
| `consulta.service` | Consultas compostas usadas pelos comandos, sem formato WhatsApp. |
| `scheduler` | Adaptar o ciclo de vida familiar ao Tico Scheduler, sem criar timers próprios. |
| Handlers | Converter comandos/menções/argumentos em chamadas de domínio e traduzir resultados em mensagens. |
| Mensagens | Formatar respostas e estados; nunca consultar MongoDB ou decidir permissões. |

Os serviços podem ser consolidados quando partilham uma operação pequena e coesa. A separação só se justifica quando reduz dependências ou permite testes melhores.

## 4. Reutilização obrigatória de funções centrais

| Necessidade | API existente preferencial | Restrição |
|---|---|---|
| Normalizar JID e identidade | `src/utils/identity.js` | Não criar outro normalizador PN/LID. |
| Resolver aliases PN/LID | `resolveIdentityAliases`, `resolveIdentityMappings`, `sameWhatsAppIdentity` | Não inferir PN a partir dos dígitos de um LID. |
| Obter remetente/participantes | `getSenderJid`, `getAlternateSenderJids`, `getParticipantJids` | Não reinterpretar campos Baileys por conta própria. |
| Resolver relacionamento actual | API de relacionamento existente, especialmente `findRelByJid` e o Map `relacionamentos` | Service familiar recebe esta capacidade por injecção; não cria outra fonte de verdade. A localização actual no handler de relacionamento é um ponto de acoplamento a avaliar. |
| Carteira | `src/utils/carteira/index.js` | Não actualizar `CarteiraGrupo` directamente a partir do handler. A semântica Gold/Prata deve ser decidida antes do tratamento. |
| Mensagens | `src/services/tico-messages/` | Não criar sender ou formatador geral paralelo. |
| Duração e tempo | `src/utils/config/tempo.js` | Usar `formatarDuracao` para intervalos; regras de idade do jogo permanecem no model `Filho.idade`. |
| Scheduler | `src/services/tico-scheduler/` | Tarefas com nome estável, prevenção de sobreposição e ciclo de paragem/religação. |
| Eventos do grupo | `src/services/tico-runtime/group-participants-events.js` | Manter um único listener de participantes; adicionar uma dependência/handler à composição, sem listeners duplicados. |
| Modo República | APIs existentes de licença parental | Executar como efeito posterior, sem fazer a criação do filho parecer desfeita em caso de falha. |

### Regras contra duplicação

1. Antes de criar função, procurar exportações centrais e consumidores existentes.
2. Verificar semântica, não apenas nomes semelhantes; só reutilizar quando contratos e garantias são equivalentes.
3. Se uma API está num handler mas precisa de ser partilhada, considerar extracção mínima ou injecção de capacidade; não importar internals de outro handler no service.
4. Se a centralização existente não cobre uma regra do domínio familiar, criar apenas essa regra familiar e documentar por que não é transversal.
5. Testes devem provar que o adapter usa a função central, em vez de reimplementar a mesma lógica no teste de produção.

## 5. Contratos de serviço

Os contratos abaixo definem semântica e forma das operações. A implementação pode ajustar assinaturas concretas, mas não pode contradizer as garantias.

### 5.1 Contexto de operação

Cada operação familiar que consulta ou altera dados recebe um contexto explícito:

- `idGrupo`: JID do grupo-alvo.
- `atorIds`: conjunto de identidades já normalizadas/expandidas pela API central.
- `sock` ou metadata: somente quando for necessária uma consulta real a participantes; socket não é passado a módulos puros.
- `agora`: data de referência opcional, injectável para testes.
- `correlationId`: identificador opcional para correlacionar logs e efeitos posteriores.

Nunca aceitar `idGrupo` ou identidade de alvo de forma implícita a partir de dados não validados do documento.

### 5.2 Resultados e erros

Serviços retornam dados de domínio ou resultados explícitos; não devolvem texto pronto para WhatsApp.

Erros esperados devem possuir `code` estável (por exemplo `RELACIONAMENTO_NAO_ELEGIVEL`, `LIMITE_FAMILIAR_ATINGIDO`, `COOLDOWN_ATIVO`, `PEDIDO_ADOCAO_EXPIRADO`, `PARTICIPANTE_NAO_AUTORIZADO`, `FILHO_NAO_ENCONTRADO`, `SALDO_INSUFICIENTE`). O handler mapeia o código para mensagem. Erros inesperados preservam a causa e são registados pelo logger existente.

Uma operação não deve responder sucesso até a persistência principal estar confirmada.

### 5.3 Garantias de nascimento

- Cooldown e capacidade precisam de comportamento seguro sob concorrência.
- O `CapacidadeFamiliaService` serializa operações do mesmo núcleo usando identidades já expandidas pelo Tico Identity; não volta a consultar ou implementar equivalência PN/LID.
- A fila actual é local ao processo. O Tico Runtime mantém um único proprietário do socket WhatsApp; qualquer novo escritor independente ou execução multi-processo deve usar reserva distribuída comum no MongoDB antes de ser autorizado.
- Nascimento e confirmação de adoção devem usar a mesma trava por núcleo.
- A criação deve produzir no máximo um filho por operação confirmada dentro do caminho de escrita serializado.
- Os efeitos do Modo República só acontecem após a confirmação da criação.
- Falha em licença/notificação não apaga o nascimento.
- Resultado informa explicitamente sucesso, tentativa sem sucesso ou impedimento por regra.

### 5.4 Garantias de adoção

- Transições de estado devem usar filtros atómicos que incluam estado actual, grupo, prazo e interveniente autorizado.
- Confirmação deve ser idempotente.
- Só a pessoa marcada pode dar consentimento adicional.
- Um pedido não pode ser confirmado depois da expiração.
- Um erro recuperável deve permitir retomar sem duplicar filho, licença ou notificação.
- O estado terminal só é escrito depois de a criação do filho correspondente estar confirmada.

### 5.5 Garantias de guarda e cuidado

- Guarda é calculada por filho e por grupo; nunca comparar apenas números de PN/LID.
- A actualização diária deve ser atómica, para duas mensagens simultâneas não inverterem a guarda duas vezes.
- Cuidado usa cooldown por filho e valida o responsável elegível.
- A actualização de atributos é limitada ao intervalo de 0 a 100.
- Falhas em cuidado de vários filhos devem retornar o resultado de cada filho ou aplicar uma estratégia de atomicidade explicitamente documentada.

### 5.6 Garantias de saúde/economia

- Estado de doença e tratamento são decididos no service de saúde.
- O débito e a actualização do filho devem ter consistência definida: transacção, operação idempotente ou compensação demonstravelmente segura conforme suporte do MongoDB.
- Não fazer actualização directa no model da carteira quando existir operação central adequada.
- A moeda apresentada precisa corresponder exactamente ao saldo debitado.

### 5.7 Ciclo de vida e scheduler

- O timestamp do último processamento deve permitir calcular os ciclos vencidos mesmo depois de um período offline.
- Uma migração de dados deve definir valor inicial para documentos antigos, sem aplicar decaimento retroactivo arbitrário.
- Job usa o Tico Scheduler, nome único e prevenção de sobreposição.
- Desconexão interrompe o job via scheduler global; reconexão não regista duplicado.
- Um ciclo falhado deve ser repetível sem duplicar decaimento.

## 6. Contrato de persistência e compatibilidade

- Manter as colecções/modelos `Filho` e `AdocaoSolicitacao` e os seus identificadores.
- Não mudar a chave de um vínculo familiar sem migração auditável.
- Não introduzir `NucleoFamiliar` até comprovar necessidade para limite/concurrency ou dados agregados.
- Índices únicos existentes são parte da regra de negócio; não os remover para facilitar migração.
- Qualquer campo novo requer valor padrão compatível, script dry-run, relatório e plano de reversão.
- A capacidade de transacção do MongoDB deve ser verificada no ambiente real antes de escolher transacções multi-documento.
- Uma camada repository só será criada para centralizar queries complexas/repetidas; acesso simples e pontual pode permanecer no service enquanto não causar duplicação.

## 7. Compatibilidade e estratégia de migração

1. Construir handlers e services novos em paralelo.
2. Testar os services contra documentos Mongoose reais e doubles controlados.
3. Testar equivalência funcional dos sete comandos.
4. Integrar com relacionamento, carteira, Modo República, Runtime, mensagens e scheduler.
5. Criar fachada de compatibilidade no handler agregador quando a API nova estiver estável.
6. Alterar dispatch do Router uma única vez, evitando dupla execução.
7. Executar regressões e validação dos dados.
8. Só então considerar substituição do handler antigo.
9. Manter o código legado como backup/referência até aprovação da migração.
10. Depois da equivalência funcional integral, migração do dispatch, regressões, verificação de importadores e confirmação de que nenhum evento/scheduler depende do legado, apagar `src/handlers/diversao/filhos.js` e os auxiliares exclusivos do sistema antigo.
11. A limpeza final remove a implementação antiga, não os modelos, colecções, índices ou documentos que o Tico Família reutiliza.

Não fazer commit, push, deploy, restart ou operação destrutiva como parte automática desta arquitectura.

## 8. Critérios de qualidade por módulo

- Uma responsabilidade principal e dependências explícitas.
- Sem import de handler em service.
- Sem lógica de negócio em mensagens.
- Sem cópia de função central existente.
- Erros de domínio previsíveis e testáveis.
- Testes unitários determinísticos com relógio e dependências injectáveis.
- Testes de integração de Mongo separados dos testes unitários.
- Node syntax check, testes dirigidos, validação do repositório e `git diff --check` antes de cada lote.
- Preferência por ficheiros com menos de 400 linhas, sem decomposição artificial.

## 9. Estado dos módulos criados nesta implementação

A base inicial já presente em `src/services/familia/` tem:
- `config.js`: constantes e balanceamento legado.
- `identidade.js`: adapter que delega normalização e expansão PN/LID ao Tico Identity.
- `estado-filho.js`: regras puras de atributos, cuidado, saúde e validação de nome; a idade usa o virtual existente do model.
- `familia.service.js`: visão composta do participante, núcleos, relação actual, filhos por responsabilidade e famílias adoptivas; recebe o lookup de relacionamento por injecção, exige o Map do grupo e agrupa núcleos por aliases PN/LID equivalentes.
- `capacidade.service.js`: serializa alterações por núcleo usando conjuntos de identidades já resolvidos pelo Tico Identity.
- `nascimento.service.js`: aplica relacionamento actual, cooldown, capacidade máxima, sorteio, criação do filho e efeito posterior de licença parental.
- `adocao.contexto.js`, `adocao.pedidos.js`, `adocao.operacoes.js` e `adocao.service.js`: contexto, pedidos, transições e conclusão idempotente de adoção.
- `adocao.dados.js`: funções puras de dados, convites e construção do filho adoptivo.
- `ciclo-vida.service.js`: alternância de guarda, catch-up de atributos, saída de pessoa adoptada e agendamento central.
- `cuidados.service.js`: coordena o cuidado de vários filhos e respeita a guarda e o cooldown por filho.
- `saude.service.js`: cura um filho doente usando a carteira central, transação MongoDB e compensação controlada quando a topologia não suporta transações.
- `filho.service.js`: valida e executa renomeação pelo repositório, com escopo de grupo e responsável.
- `handlers/familia/index.js`: composição única dos serviços e exportação dos sete comandos públicos.
- `handlers/familia/*.js`: adaptadores de nascimento, adoção, consultas, cuidado/saúde e contexto de menções.
- `src/handlers/familia/grupo.js`: contexto de participantes e menções por metadata actual, com aliases PN/LID e rejeição de ambiguidades.
- `src/handlers/familia/mensagens/filho.js`: apresentação específica de idade, barras de atributos e emoji, fora dos services.
- `src/repositories/familia/filtros.js`: construtores de filtros de persistência com escopo de grupo.
- `filho.repository.js` e `adocao.repository.js`: consultas e escritas repetidas dos modelos de domínio.
- `usuario.repository.js`: consulta e reserva atómica do campo de cooldown já existente em Usuario.
- `filho.repository.js`: inclui atualização atómica dos atributos de cuidado, com condições separadas de responsável e cooldown.
- `filho.repository.js`: inclui leitura de ciclo de vida e remoção de vínculo adoptivo restrita por grupo e pessoa.
- `src/repositories/familia/index.js`: fachada dos repositórios.
- `index.js`: fachada de exportação.
- `tests/services/familia/core.test.js`: testes unitários da fundação.
- `tests/repositories/familia/repositories.test.js`: testes de escopo de grupo, consultas e actualizações condicionais dos repositórios.
- `tests/repositories/familia/cuidado.repository.test.js`: teste do filtro combinado de responsável e cooldown na actualização atómica.
- `tests/services/familia/familia.service.test.js`: regressões da composição dos núcleos familiar e adoptivo, aliases PN/LID e detecção de pares com identidades sobrepostas.
- `tests/services/familia/capacidade.service.test.js`: serialização por núcleo e paralelismo entre núcleos distintos.
- `tests/services/familia/nascimento.service.test.js`, `nascimento.effects.test.js` e `nascimento.concorrencia.test.js`: regras de nascimento, cooldown, limite, integração parental e concorrência.
- `tests/services/familia/adocao.service.criacao-consentimento.test.js` e `adocao.service.transicoes.test.js`: criação, consentimento, cancelamento, limites, expiração e recuperação idempotente.

As Fases 6, 7 e 8 têm os serviços de domínio concluídos. A Fase 9 aplicou o cutover dos sete comandos, do scheduler e do listener único de participantes. A última bateria integral direccionada de domínio, handlers e Runtime executou **186/186 testes aprovados**. A Fase 10 continua com validação estática final e integração MongoDB controlada pendentes; nenhum dado real foi migrado.
