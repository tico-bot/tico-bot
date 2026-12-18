# Tico Família — especificação funcional e auditoria

**Estado:** Fase 1 — auditoria e especificação concluída para a primeira versão do domínio.
**Fonte funcional:** implementação atual em `src/handlers/diversao/filhos.js`, modelos de relacionamentos e integrações consultadas no repositório.
**Regra de compatibilidade:** este documento descreve o comportamento observado; não aprova, por si só, mudanças de balanceamento ou de comportamento.

## 1. Objectivo e fronteira

O Tico Família será um subsistema de domínio para nascimento, adoção, consultas familiares, guarda, cuidados, saúde e ciclo de vida. A nova implementação será desenvolvida em paralelo com o handler antigo.

Durante a construção:
- O handler antigo continua a ser a referência funcional e permanece intacto.
- Os comandos públicos continuam a ser encaminhados somente para a implementação antiga.
- O novo código não cria outra base de dados, outras coleções familiares ou registos paralelos.
- A migração de dispatch só ocorrerá depois de testes de equivalência, integração e validação dos dados.
- Nenhum registo familiar será apagado ou transformado como efeito colateral de uma reorganização.

## 2. Comandos e comportamento observado

Os sete comandos funcionais existentes são:

| Comando | Comportamento actual | Regras observadas |
|---|---|---|
| `!tentarfilho` | Tenta criar um filho biológico para o casal actual. | Exige relacionamento activo registado no grupo; probabilidade de 40%; máximo de 3 filhos para o par actual; cooldown de 20 minutos; cooldown é reservado por actualização atómica em `Usuario`. |
| `!adotarfilho` | Inicia, aceita, recusa ou cancela pedidos de adoção. | Prazo de 15 minutos; aprovação do parceiro; para membro real do grupo, consentimento adicional da pessoa marcada; estados persistidos no modelo de solicitações. |
| `!filho` | Consulta os filhos associados ao participante e apresenta perfil/atributos. | Considera filhos dos quais a pessoa é responsável; também apresenta estado de guarda e saúde conforme os registos. |
| `!familia` | Apresenta núcleos familiares, responsáveis, filhos e relações adoptivas. | Inclui o casal actual, filhos de relações anteriores e a família adoptiva da pessoa marcada quando aplicável. Uso em grupo. |
| `!cuidarfilho` | Cuida dos filhos disponíveis para o responsável. | Cooldown de 20 horas por filho; guarda é verificada individualmente; ganhos: felicidade +20, fome +25, sono +20 e alegria +20, limitados a 100. |
| `!remediofil` | Compra tratamento e cura o primeiro filho doente encontrado. | Custo legado configurado como 300; cura um filho por execução; redefine os quatro atributos para 60. A unidade monetária exibida e o campo debitado precisam de decisão/validação. |
| `!renomearfilho` | Altera o nome de um filho. | Máximo de 20 caracteres; não aceita quebra de linha nem `@`; qualquer um dos dois responsáveis pode renomear, sem depender da guarda ou do cooldown de cuidado. Com vários filhos, é necessário seleccionar pelo número apresentado. |

`!menufilho` é uma entrada de interface encaminhada para o menu próprio; não substitui nenhum dos sete comandos funcionais.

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
| Felicidade | 100 | +20 | -10 | 60 |
| Fome | 100 | +25 | -15 | 60 |
| Sono | 100 | +20 | -10 | 60 |
| Alegria | 100 | +20 | -10 | 60 |

- O ciclo actual aplica decaimento a cada seis horas.
- A doença é activada quando felicidade chega a zero; fome, sono e alegria a zero, isoladamente, não activam a doença no código observado.
- A idade do jogo é calculada pela regra de sete dias reais por ano; o model `Filho` já expõe o virtual `idade`.
- O ciclo actual depende de `setInterval` em memória. Não há campo persistido equivalente a `lastNeedsUpdate` para recuperar ciclos perdidos enquanto o bot está desligado.
- O cuidado regista `ultimoCuidado`; a guarda e o cooldown são avaliados por filho.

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

| Risco | Evidência actual | Tratamento previsto |
|---|---|---|
| Limite de filhos em concorrência | Contagem e criação não formam reserva atómica única. | Definir mecanismo de capacidade/concorrência na fundação de dados; testar chamadas simultâneas. |
| Decaimento durante offline | `setInterval` actual não recupera períodos perdidos. | Desenhar catch-up com timestamp persistido e migração compatível; não alterar o schema antes de aprovar o plano. |
| Scheduler duplicável/órfão | O handler usa `setInterval` directo e não devolve cleanup. | Integrar tarefa nomeada no Tico Scheduler na fase de ciclo de vida. |
| Cobrança do remédio | O código debita `CarteiraGrupo.gold` directamente e faz estorno manual; a formatação apresenta o valor como “prata”. | Confirmar unidade e operação central de carteira antes de reconstruir a compra. |
| Guarda e estado de relacionamento | A guarda depende de queries/aliases e do estado de relacionamento já existente. | Reutilizar o estado canónico e testar reconciliação, separação e mudança diária; não duplicar o motor de relacionamentos. |
| Cuidado em lote | Vários filhos são gravados sequencialmente. | Definir tratamento de falha parcial e idempotência por filho. |
| Saída de pessoa adoptada | Evento de saída executa `deleteMany` sobre o vínculo adoptivo real. | Decisão funcional pendente: encerramento lógico com histórico ou remoção definitiva. Não escolher silenciosamente. |
| Integrações parentais | Licenças são efeitos posteriores ao nascimento/adoção. | Separar confirmação do domínio de efeitos complementares e reportar falhas sem mentir sobre o estado familiar. |
| Limite por casal vs histórico | Limite é consultado para o par actual; a família pode apresentar outros núcleos anteriores. | Preservar a regra actual até uma decisão explícita de balanceamento. |

## 7. Decisões ainda não aprovadas

1. **Saída do membro adoptado:** manter a exclusão definitiva actual ou passar para encerramento lógico, conservando histórico?
2. **Moeda do remédio:** o custo 300 representa Gold ou Prata? A fonte actual é inconsistente entre débito e texto.
3. **Capacidade familiar concorrente:** qual mecanismo de reserva deve proteger o máximo de três filhos, incluindo nascimento e adoção?
4. **Recuperação do ciclo de vida:** qual precisão e política de catch-up será aplicada a cada período offline? A regra de seis horas deve ser preservada inicialmente.
5. **Política de família após saída de um responsável:** a regra actual fecha relacionamentos automaticamente e conserva os filhos no núcleo; precisam ser especificados os direitos de cuidado e guarda em cenários de saída/retorno.

Esses itens são decisões de produto/negócio, não devem ser resolvidos por suposição durante uma refatoração.

## 8. Critérios de aceitação da especificação

- Os sete comandos e o menu foram identificados.
- Regras e tempos actuais foram registados.
- Modelos e índices existentes foram inventariados.
- Integrações centrais e pontos de composição foram mapeados.
- Riscos de concorrência, cobrança, scheduler, histórico e efeitos posteriores foram explicitados.
- Nenhuma alteração de comportamento ou de dados é autorizada apenas por esta especificação.

**Resultado da Fase 1:** baseline funcional documentada; pontos em aberto destacados para decisão, arquitectura ou validação técnica.
