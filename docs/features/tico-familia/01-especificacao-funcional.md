# Tico Família — especificação funcional e auditoria

**Estado:** auditoria histórica, actualizada com a interface e as regras operacionais implementadas.
**Fonte funcional:** baseline histórica dos comandos antigos, complementada pela implementação modular actual em `src/handlers/familia/`, serviços, repositórios e Router.
**Regra de compatibilidade:** este documento descreve o comportamento observado; não aprova, por si só, mudanças de balanceamento ou de comportamento.

## 1. Objectivo e fronteira

O Tico Família é um subsistema de domínio para nascimento, adoção, consultas familiares, guarda, cuidados, saúde e ciclo de vida. O desenvolvimento em paralelo e o handler antigo descritos na auditoria são contexto histórico: o cutover foi concluído e o handler exclusivo legado foi removido. A implementação actual é modular em `src/handlers/familia/`, `src/services/familia/` e `src/repositories/familia/`.

As regras de compatibilidade continuam válidas: os modelos e registos familiares existentes são reutilizados, não há colecções duplicadas e a reorganização não executa migração destrutiva.

## 2. Comandos e comportamento observado

Os comandos funcionais públicos do Tico Família são:

| Comando | Comportamento actual | Regras observadas |
|---|---|---|
| `!tentarfilho` | Tenta criar um filho biológico para o casal actual. | Exige relacionamento activo registado no grupo; probabilidade de 40%; máximo de 3 filhos para o par actual; cooldown de 20 minutos; cooldown é reservado por actualização atómica em `Usuario`. |
| `!adotarfilho` | Inicia, aceita, recusa ou cancela pedidos de adoção. | Prazo de 15 minutos; aprovação do parceiro; para membro real do grupo, consentimento adicional da pessoa marcada; estados persistidos no modelo de solicitações. |
| `!filho` | Consulta os filhos associados ao participante e apresenta perfil/atributos. | Considera filhos dos quais a pessoa é responsável; também apresenta estado de guarda e saúde conforme os registos. |
| `!familia` | Apresenta núcleos familiares, responsáveis, filhos e relações adoptivas. | Inclui o casal actual, filhos de relações anteriores e a família adoptiva da pessoa marcada quando aplicável; para cada filho doente, mostra o comando individual de tratamento e o custo. Uso em grupo. |
| `!alimentarfilho <nome>` | Alimenta uma criança específica. | Seleção da criança por nome; o sistema escolhe automaticamente um dos alimentos disponíveis no inventário familiar; recupera apenas fome. |
| `!dormirfilho <nome>` | Inicia o descanso de uma criança específica. | Descanso persistido de 2 horas; recupera até +40 de sono ao terminar; cooldown de 4 horas por filho. |
| `!carinhofilho <nome>` | Demonstra carinho a uma criança específica. | Recupera apenas felicidade (+20); cooldown de 30 minutos por filho. |
| `!brincarfilho <nome> <brinquedo>` | Brinca com uma criança específica. | Consome um brinquedo do inventário familiar; recupera apenas alegria. |
| `!remediofil <nome>` | Compra tratamento para a criança identificada. | Custo de 300 Pratas pela carteira central; redefine os quatro atributos para 60. |
| `!renomearfilho "nome actual" | novo nome` | Altera o nome da criança identificada pelo nome actual. | Máximo de 20 caracteres; nome único no núcleo do responsável; não aceita quebra de linha nem `@`. |

`!lojafamilia` abre o catálogo de alimentos e brinquedos infantis. `!menufilho` é uma entrada de interface encaminhada para o menu próprio. O antigo `!cuidarfilho` foi removido e não deve ser reintroduzido.

## 3. Regras actuais do domínio

### 3.1 Nascimento biológico

1. O participante precisa pertencer a um relacionamento activo reconhecido para aquele grupo.
2. O sistema identifica o parceiro e as identidades equivalentes PN/LID.
3. O limite actual é de três filhos para o par consultado.
4. O cooldown de 20 minutos é guardado em `Usuario.ultimaTentativaFilho`.
5. A reserva do cooldown é atómica; a verificação do máximo de filhos não é uma reserva atómica conjunta.
6. A probabilidade de nascimento é 40%.
7. Um nascimento cria `Filho` com os quatro atributos a 100, estado saudável e guarda inicialmente livre.
8. Quando o Modo República está activo, o nascimento pode activar licença parental de 48 horas. Esta integração acontece depois de o registo do filho ser criado.

### 3.2 Adoção

1. A adoção ocorre no grupo do casal.
2. O casal tem de ter relacionamento persistido e ambos os responsáveis devem constar da metadata de participantes do grupo.
3. Sem menção de pessoa, o sistema gera uma criança fictícia.
4. Com menção, exactamente uma pessoa real do grupo é seleccionada; depois da aprovação dos responsáveis, essa pessoa ainda precisa consentir.
5. Os convites podem ser listados e seleccionados por número quando existe mais de um convite activo.
6. O pedido expira após 15 minutos.
7. A criação de filho adoptivo é idempotente por `adocaoSolicitacaoId`; índices únicos ajudam a impedir duplicação.
8. Uma pessoa real pode ter apenas um vínculo de adoção por grupo, conforme índice único do modelo `Filho`.
9. O limite de três filhos é novamente verificado durante a confirmação da adoção.
10. Licença parental do Modo República é uma integração posterior à conclusão da adoção; uma falha dessa integração não desfaz o registo familiar.

Estados do modelo `AdocaoSolicitacao`:
- Não terminais: `pendente`, `processando`.
- Terminais: `aceita`, `recusada`, `cancelada`, `expirada`.

### 3.3 Núcleo familiar e histórico

- O registo de cada filho contém o grupo e os dois responsáveis.
- Um participante pode ter filhos em pares diferentes, preservando núcleos anteriores.
- Uma pessoa real adoptada é identificada separadamente em `adotadoUsuarioId`.
- A consulta de família reúne os registos relevantes por responsável, pelo casal actual e pela identidade de uma pessoa adoptada.
- Não existe actualmente uma colecção independente `NucleoFamiliar`; o núcleo é reconstruído a partir dos documentos `Filho` e do estado de relacionamento.

### 3.4 Guarda compartilhada

- Se o casal está junto, a guarda é livre (`guardaAtual = null`).
- Se está separado, a guarda é alternada diariamente.
- Quando não existe guarda definida, o responsável A fica inicialmente com ela.
- Após um dia, a guarda muda para o outro responsável.
- A situação actual do relacionamento é consultada dinamicamente.
- A guarda não impede renomear; afecta a elegibilidade de cuidado.

### 3.5 Saúde, cuidados e ciclo de vida

| Atributo | Inicial | Cuidado | Decaimento por ciclo | Após remédio |
|---|---:|---:|---:|---:|
| Felicidade | 100 | +20 com carinho | -10 | 60 |
| Fome | 100 | Depende do alimento comprado | -15 | 60 |
| Sono | 100 | Até +40 após 2h de descanso | -10 fora do descanso | 60 |
| Alegria | 100 | Depende do brinquedo comprado | -10 | 60 |

- O ciclo actual aplica decaimento a cada trinta minutos.
- Cada acção tem cooldown independente por filho: 30 minutos para alimentação, carinho e brincadeira; 4 horas entre inícios de descanso.
- O descanso suspende a perda de sono durante o repouso; a recuperação só é aplicada uma vez quando o período termina.
- A doença é activada quando felicidade chega a zero; fome, sono e alegria a zero, isoladamente, não activam a doença no código observado.
- A idade do jogo é calculada pela regra de sete dias reais por ano; o model `Filho` já expõe o virtual `idade`.
- O ciclo actual usa o Tico Scheduler central e `ultimaAtualizacaoAtributos` persistido para recuperar ciclos decorridos enquanto o bot está desligado.
- Os timestamps `ultimoAlimento`, `ultimoSono`, `ultimoCarinho` e `ultimaBrincadeira` registam cooldowns independentes por filho. A guarda é avaliada individualmente.
- A selecção por nome normaliza acentos, capitalização e espaços; nomes duplicados recebem um complemento de origem, sexo, data e código curto para seleccionar a criança exacta, nunca por posição ou escolha aleatória.
- Alimentos e brinquedos infantis ficam em `CarteiraGrupo.itensFamilia`, separado de `itensPets` e do inventário geral.

## 4. Persistência existente

| Modelo | Responsabilidade observada | Restrições importantes |
|---|---|---|
| `Filho` | Filho biológico/adoptivo, atributos, saúde, responsáveis, guarda e timestamps. | Índice do pedido de adoção único; índice parcial único por pessoa adoptada e grupo; índice por grupo e par. |
| `AdocaoSolicitacao` | Pedido, participantes, pessoa adoptada, prazo, estado e filho criado. | Código único; índice parcial único para pedido activo por casal/grupo; índice por estado e expiração. |
| `Relacionamento` | Relação persistida entre dois participantes num grupo. | Índice único composto por grupo e participantes. |
| `Usuario` | Identidade de conta e dados legados do relacionamento; cooldown de nascimento. | O estado de relacionamento também existe num mapa em memória e deve ser coordenado com o subsistema actual. |
| `CarteiraGrupo` | Saldo e dados económicos por utilizador/grupo. | A família não deve alterar o saldo directamente quando existe API central de carteira. |

Modelos reais já existentes em `src/models/relationships/`; as fachadas antigas em `src/models/` permanecem compatíveis. Os modelos não serão recriados sem necessidade comprovada.

## 5. Integrações que devem ser preservadas

| Área | Implementação existente a reutilizar |
|---|---|
| Identidade PN/LID | `src/utils/identity.js` e `src/utils/identity/identity.js` |
| Relacionamentos | `src/handlers/relacionamento/index.js` e `src/utils/games/relacionamentos.js`; o acesso ao estado em memória é actualmente exposto pelo handler de relacionamentos. |
| Carteira | `src/utils/carteira/index.js` e módulos internos de carteira. |
| Mensagens | `src/services/tico-messages/`; manter as fachadas de compatibilidade existentes. |
| Tempo/duração | `src/utils/config/tempo.js` e `src/utils/tempo.js`. |
| Scheduler | `src/services/tico-scheduler/`; não introduzir intervalos órfãos. |
| Eventos de participantes | Listener único em `src/services/tico-runtime/group-participants-events.js`. |
| Modo República | `src/handlers/republica/economia.js` e `src/handlers/republica/social.js`. |
| Router e menus | `src/router.js`, `src/handlers/diversao/index.js` e menus existentes. |

O Tico Família não deve importar internals de handlers transversais para copiar funções. Quando uma API existente ainda estiver num handler, a integração deve ser injectada por uma fronteira explícita; eventual extracção para serviço transversal será avaliada no mapa de dependências, sem criar um segundo comportamento.

## 6. Riscos e problemas observados

| Risco / área | Situação actual | Tratamento implementado |
|---|---|---|
| Limite de filhos em concorrência | Nascimento e adoção partilham uma reserva serializada por núcleo. | `capacidade.service.js`; testes concorrentes protegem o limite de três filhos. |
| Decaimento durante offline | O atributo é actualizado por blocos de 30 minutos a partir de `ultimaAtualizacaoAtributos`. | Catch-up persistido no ciclo de vida, sem penalização retroactiva para documentos legados sem timestamp. |
| Scheduler duplicável/órfão | O ciclo familiar usa o Tico Scheduler central. | Tarefa nomeada, sem timers por filho ou handlers duplicados. |
| Cobrança do remédio | Tratamento de um filho indicado pelo nome custa 300 Pratas. | API central de carteira, fluxo transaccional e compensação em modo standalone. |
| Guarda e estado de relacionamento | A guarda reutiliza estado e aliases PN/LID do sistema central. | Reconciliação e alternância diária cobertas por testes. |
| Cuidados | Não existe acção em lote. | Alimentação, descanso, carinho e brincadeira são acções individuais, cada uma com timestamp/cooldown por filho. |
| Saída de pessoa adoptada | O evento de saída remove o vínculo adoptivo real do grupo de origem. | Comportamento actual coberto por teste; a eventual preservação de histórico por encerramento lógico continua uma decisão de produto separada. |
| Integrações parentais | Licenças são efeitos posteriores ao nascimento/adoção. | Falha de efeito complementar não desfaz nem oculta o registo familiar confirmado. |
| Limite por casal vs histórico | O limite é aplicado ao par actual; a visão de família conserva outros núcleos. | Regra de produto actual preservada. |

## 7. Decisões de produto residuais

1. **Saída de pessoa adoptada:** a implementação actual remove o vínculo adoptivo real ao sair do grupo. Uma evolução futura pode substituir a remoção por encerramento lógico, desde que exista decisão explícita sobre a preservação do histórico.
2. **Saída de um responsável:** a regra actual fecha o relacionamento e conserva os filhos no núcleo; direitos de cuidado/guarda em cenários de saída e retorno podem receber uma especificação adicional.

As restantes decisões técnicas da auditoria inicial foram resolvidas na implementação: o remédio custa 300 Pratas e usa a carteira central; a capacidade concorrente é protegida pelo serviço de capacidade; e o ciclo de vida recupera blocos offline a cada 30 minutos com timestamp persistido e scheduler central.

## 8. Critérios de aceitação da especificação

- Os comandos históricos e actuais, a loja familiar, os fluxos de cuidados individuais e os respectivos menus estão documentados.
- Regras e tempos actuais foram registados.
- Modelos e índices existentes foram inventariados.
- Integrações centrais e pontos de composição foram mapeados.
- Riscos de concorrência, cobrança, scheduler, histórico e efeitos posteriores foram explicitados.
- Nenhuma alteração de comportamento ou de dados é autorizada apenas por esta especificação.

**Resultado da Fase 1:** baseline funcional documentada; pontos em aberto destacados para decisão, arquitectura ou validação técnica.
