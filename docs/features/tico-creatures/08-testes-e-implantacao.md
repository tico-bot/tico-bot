# Tico Creatures — Etapa 8: Testes e Implantação

**Documento:** 08 — Testes e Implantação  
**Versão:** 0.1 (plano de qualidade e entrega incremental)  
**Estado:** Lotes A–H concluídos localmente; primeira fatia de integração MongoDB isolada aprovada na Fase 10; prontidão total para piloto, piloto real e implantação ainda não aprovados  
**Dependências:** Etapas 1–7, ainda sujeitas à aprovação de design  
**Escopo:** critérios de qualidade, simulações, testes de integração, pilotos, monitorização, reversão e sequência de entrega.  
**Fora do escopo desta entrega:** publicação em produção, activação para grupos, migração de jogadores, importação do Acervo Clássico e reinício do bot.

---

## 1. Objetivo

Definir como Tico Creatures será testado, colocado em funcionamento e acompanhado sem comprometer o Tico Pets, a economia, os dados do grupo ou a sessão WhatsApp.

A implantação deverá ser gradual, reversível e baseada em critérios de aceitação. Uma funcionalidade só avança quando a anterior tem testes suficientes e não altera o comportamento dos sistemas legados.

Princípio central:

> O lançamento não é uma única operação. É uma sequência de funcionalidades isoladas, cada uma com dados próprios, validação, observação e possibilidade de desactivação.

## 2. Situação da implementação

### 2.1 Lote A — Catálogo e progressão pura

**Estado: implementado localmente e validado.**

Ficheiros criados:

- `src/config/tico-creatures/catalogo.js`
- `src/utils/games/tico-creatures/progressao.js`
- `tests/config/tico-creatures/catalogo.test.js`
- `tests/utils/games/tico-creatures/progressao.test.js`

Integração visual existente:

- `src/handlers/diversao/tico-creatures/mensagens.js`
- `tests/handlers/diversao/tico-creatures/mensagens.test.js`

O catálogo estático contém as 12 espécies candidatas, as seis afinidades, quatro raridades, sete habitats e as habilidades-assinatura em estado conceptual. Cada espécie conserva 200 pontos distribuídos por Vigor, Ataque, Defesa e Agilidade.

O módulo de progressão contém:
- curva de XP para os níveis 1–100;
- cálculo de nível por XP;
- progresso e excedente no nível máximo;
- pontos de desenvolvimento a cada cinco níveis;
- validação da distribuição de até oito pontos por atributo;
- cálculo dos atributos desenvolvidos a partir da base;
- seis patentes do Explorador.

O catálogo e as fórmulas são módulos puros. Não importam MongoDB, Baileys, handlers, sessão WhatsApp nem ficheiros do Tico Pets.

### 2.2 Lote B — Modelos Creature e CreatureCollection

**Estado: implementado localmente e validado sem ligação à base de dados.**

Ficheiros criados:

- `src/models/games/tico-creatures/Creature.js`
- `src/models/games/tico-creatures/CreatureCollection.js`
- `tests/models/games/tico-creatures/models.test.js`

O modelo Creature inclui identidade individual, espécie validada contra o catálogo estático, proprietário canónico e grupo, apelido opcional, origem, XP, nível derivado, pontos distribuídos, vínculo, temperamento, forma, técnicas e estado de cuidados separado do Vigor de combate.

O modelo CreatureCollection guarda apenas companionCreatureId e teamCreatureIds, com revisão para controlo de concorrência. A equipa aceita até três indivíduos distintos e o companheiro principal tem de ocupar um dos lugares. O esquema não duplica a coleção inteira nem replica os dados do indivíduo.

Índices declarados: creatureId único, consultas por proprietário/grupo e unique(ownerKey, groupId) para a composição da coleção. Os testes inspeccionam os esquemas e validam as regras sem abrir conexão MongoDB nem criar índices numa base real.

### 2.3 Testes e validação dos Lotes A–H

`npm run test:creatures` cobre catálogo, progressão, modelos, encontros, captura, ledger, treino, distribuição, handlers, identidade e regressões da interface.

| Bateria | Resultado |
|---|---:|
| `npm run test:creatures` — Lotes A–H | 198/198 |
| `npm run test:creatures:integration` — MongoDB isolado | 7/7 |
| `npm run test:progressao` — CarteiraGrupo legado | 12/12 |
| `npm run test:pet-spawn` — PetSpawn legado | 3/3 |
| **Total** | **220/220** |

A resolução PN/LID usa a fachada central `src/utils/identity`; apenas vínculos verificados pelo router podem substituir o JID principal. A CarteiraGrupo e o PetSpawn mantiveram as suas regressões aprovadas.

`npm run check`: **764 ficheiros, 728 JavaScript e 7 JSON; zero falhas de sintaxe, JSON ou marcadores**. `git diff --check`: sem erros; apenas avisos de conversão LF/CRLF.

### 2.4 Lote D — Encontros persistentes e captura

**Estado: implementado localmente; primeira fatia validada contra MongoDB 9.0.8 isolado na Fase 10.** O teste real cobriu índices, unicidade da vaga por grupo, criação concorrente de encontros e captura idempotente. Não cobriu ainda replica set, reinício forçado ou matriz completa de recuperação. O modelo mantém uma vaga por grupo, reserva de 30 segundos, validade de uma hora, cooldown de 30 minutos e até três tentativas por jogadores distintos.

`!terralume`, `!encontro`, `!sintonizar` e `!expedicao` estão ligados ao router. A expedição exige administrador e allowlist. A exploração fica desligada por padrão. `!explorar` continua reservado ao alias legado de mineração. Não há scheduler automático nem esferas especiais; nenhum inventário legado é consumido.

### 2.5 Lote E — Desenvolvimento, treino e XP

**Estado: implementado localmente; ledger de XP e índice de sessão testados em MongoDB isolado; fluxo integral de treino ainda não validado num replica set.**

- Modelos `CreatureTrainingSession` e `CreatureRewardLedger`; `Creature` recebe recibos de XP e revisão de concorrência.
- Treino de 30 minutos, quatro focos descritivos, recompensa provisória de 35 XP e máximo de dois resgates por criatura/dia, no fuso `America/Sao_Paulo`.
- XP, recibo e revisão são aplicados na mesma actualização condicional da criatura. O ledger permite recuperar falhas entre o crédito e a confirmação sem duplicar XP.
- Distribuição CAS dos pontos de desenvolvimento, um ponto por cada cinco níveis e limite de oito pontos adicionais por atributo.
- Comandos curtos: `!treino <número> [foco]`, `!treino <número> resgatar`, `!atributos <número> <atributo> [quantidade]` e `!progresso <número>`; aliases extensos anteriores continuam reconhecidos.

O Lote E não implementa XP do Explorador, missões, Prata, recompensas PvP ou evolução de forma. `!treinar` e `!resgatar` permanecem inalterados no Tico Pets. Não houve escrita em `CarteiraGrupo`, migração, activação, reinício ou publicação.
## 3. Portões de qualidade

Cada lote deverá atravessar os seguintes portões:

### Portão 1 — Regras e contrato

- Documento de domínio identifica o comportamento esperado.
- Entradas, saídas e erros são definidos.
- Limites e estados inválidos são conhecidos.
- Regras numéricas têm testes de fronteira.
- Nenhum ID provisório é tratado como contrato publicado sem revisão.

### Portão 2 — Testes unitários

- Fórmulas determinísticas são testadas sem rede nem MongoDB.
- Estados e transições são testados isoladamente.
- Dados inválidos e limites são exercitados.
- Sorteios podem receber um gerador aleatório injetável.
- Repetições da mesma operação têm resultados consistentes.

### Portão 3 — Persistência e concorrência

- Índices únicos impedem duplicações críticas.
- Actualizações verificam o estado esperado.
- Concorrência é testada com pedidos simultâneos.
- A recuperação após falhas entre operações é demonstrada.
- Não se depende de memória local para garantir integridade.
- Transacções MongoDB são usadas quando disponíveis, mas não substituem idempotência.

### Portão 4 — Regressão do Tico

- Testes direccionados de Tico Pets, PetSpawn e CarteiraGrupo passam.
- Tico Messages e a interface continuam a preservar cartões sem duplicação.
- O Router mantém matching e precedência dos comandos existentes.
- Identidade PN/LID continua a resolver o mesmo proprietário.
- Nenhum serviço de sessão WhatsApp é iniciado, reiniciado ou modificado como efeito de testes unitários.

### Portão 5 — Piloto controlado

- Funcionalidade protegida por activação explícita por grupo.
- Grupo piloto e administradores identificados antes de qualquer activação.
- Dados de teste separados dos dados reais.
- Logs e métricas permitem detectar duplicações, falhas e bloqueios.
- Existe procedimento de desactivação e recuperação.
- Sem migração automática de dados legados.

### Portão 6 — Expansão

- O piloto não apresenta falhas críticas.
- Os indicadores definidos abaixo permanecem dentro dos limites aprovados.
- Problemas conhecidos estão documentados.
- A expansão ocorre por grupos e funcionalidades, não por activação global imediata.

## 4. Matriz de testes por domínio

| Domínio | Testes obrigatórios | Bloqueador de lançamento |
|---|---|---|
| Catálogo | IDs, atributos, habitats, afinidades, raridade e referências | Espécie inconsistente ou referência inexistente |
| Progressão | Limites de XP, níveis, pontos, patentes e atributos | XP duplicado ou pontos não conquistados |
| Coleção | Propriedade, grupo, equipa, apelido e referências | Acesso a criatura de outro utilizador |
| Captura | Reserva, tentativas, expiração, bolas e concorrência | Duas capturas para o mesmo encontro |
| Encontros | Estados, temporização e recuperação após reinício | Encontro activo duplicado ou estado perdido |
| Missões | Período, progresso, conclusão e resgate | Recompensa duplicada ou progresso de outro grupo |
| Recompensas | Ledger, chaves únicas e recuperação | XP, item ou Prata concedidos duas vezes |
| Combate | Ordem de turno, dano, efeitos, timeout e resultado | Acções aplicadas fora de ordem ou combate sem recuperação |
| Interface | Cartão Tico, texto, imagens, fallback e Native Flow | Cartão ilegível ou resposta de sucesso falsa |
| Compatibilidade | Tico Pets, CarteiraGrupo, PetSpawn e Tico Messages | Regressão em comando ou dado legado |

## 5. Simulações de equilíbrio

As fórmulas precisam de ser simuladas antes de se tornarem regras definitivas.

### 5.1 Catálogo e combate

Simular todas as espécies com:
- níveis 1, 10, 25, 50 e 100;
- distribuições de desenvolvimento em Potência, Guarda, Mobilidade e Equilíbrio;
- cada combinação de afinidade;
- técnicas de poder baixo, médio e alto;
- efeitos e guarda;
- extremos de Agilidade e Defesa.

Verificar:
- que a raridade não cria bónus ocultos;
- que nenhum atributo ultrapassa os limites aprovados;
- que vantagem de afinidade não garante vitória;
- que as espécies defensivas não tornam as batalhas intermináveis;
- que criaturas comuns continuam competitivas;
- que o nível máximo não produz dano desproporcional.

### 5.2 XP e ritmo de progresso

Simular perfis de utilização:
- jogador casual;
- jogador regular;
- jogador muito activo;
- jogador que participa principalmente em batalhas;
- jogador que prefere exploração e colecção.

Medir o tempo aproximado até aos níveis de referência, às patentes e aos habitats. Comparar os limites diários com a frequência realista das actividades.

Se a progressão casual ficar demasiado lenta ou a repetição intensa produzir crescimento excessivo, ajustar recompensas e limites antes de gravar dados reais.

### 5.3 Economia

Antes de conceder Prata:
- listar todas as fontes e saídas de Prata do Tico;
- simular a entrada de recompensas de RPG;
- calcular o efeito no saldo médio por grupo;
- verificar se os itens opcionais têm custos proporcionais;
- impedir conversão de cosméticos ou progresso em vantagem competitiva.

A primeira versão deve preferir XP, títulos e itens cosméticos, sem adicionar pagamentos diários de Prata em paralelo às missões existentes.

## 6. Ambientes de teste

### Local isolado

- Usar base de dados de teste separada.
- Não reutilizar a base de dados de produção.
- Não usar credenciais ou sessão WhatsApp real.
- Factory de dados cria jogadores, grupos e criaturas sintéticas.
- Limpeza limitada ao namespace da base de teste.

### Integração

- Testar modelos e serviços contra MongoDB isolado.
- Cobrir índices únicos e actualizações concorrentes.
- Simular timeout, indisponibilidade e reinício do processo.
- Verificar recuperação das operações pendentes.
- Validar que o Router e os handlers não enviam sucesso antes da persistência.

### Pré-lançamento

- Versão exacta do código identificada.
- Documentos e índices revistos.
- Cópia de segurança confirmada.
- Feature flag desligada por padrão.
- Nenhuma tarefa automática cria encontros para grupos não habilitados.
- Um plano de retorno à versão anterior está disponível.

## 7. Estratégia de activação e implantação

A implantação deverá acontecer nesta ordem:

1. **Desenvolvimento local:** implementar e testar os lotes A–G sem activação em grupos.
2. **Integração isolada:** executar testes com uma base MongoDB exclusiva para Tico Creatures.
3. **Modo de leitura:** expor bestiário e consultas sem permitir captura ou alteração de dados reais.
4. **Piloto opt-in:** habilitar explicitamente um grupo de teste com participantes informados.
5. **Piloto funcional:** activar captura, coleção e progressão de forma gradual, mantendo batalha desabilitada até passar a sua própria validação.
6. **Batalha controlada:** activar PvP apenas depois dos testes de persistência, timeout e recompensa.
7. **Expansão:** aumentar grupos habilitados após avaliação dos indicadores.

### Feature flag

O nome técnico e a forma de persistência ainda serão definidos no lote de integração. Requisito mínimo:

- activação por groupId;
- desligado por padrão;
- leitura centralizada;
- alteração com autorização administrativa;
- capacidade de desactivar sem apagar os dados já criados;
- sem modificar as flags de Tico Pets ou a política de PetSpawn.

O flag deve ser verificado no handler e novamente no caso de uso quando a operação puder alterar estado.

### Separação por funcionalidades

A activação deve ser granular:
- bestiário e consulta;
- coleção;
- exploração e encontros;
- captura;
- progressão e missões;
- equipa e técnicas;
- combate.

Desligar captura não deve apagar a coleção; desligar combate não deve impedir consultas de criaturas.

## 8. Monitorização do piloto

Registar métricas agregadas e IDs de correlação, sem expor credenciais ou dados pessoais desnecessários.

Indicadores:
- capturas iniciadas, concluídas, falhadas e expiradas;
- tentativas de captura rejeitadas por concorrência;
- duplicações impedidas pelo ledger;
- recompensas pendentes e tempo de recuperação;
- erros de validação por domínio;
- batalhas sem conclusão e timeouts;
- duração média das operações;
- falhas de envio de cartões ou imagens;
- número de grupos habilitados;
- alterações inesperadas nos handlers legados.

### Condições de pausa imediata

- indivíduo com proprietário ou grupo incorreto;
- XP, item ou Prata duplicados;
- perda de encontro ou batalha após reinício;
- acesso indevido a coleção;
- regressão de comandos do Tico Pets;
- crescimento de saldo fora do orçamento;
- falha que impeça desactivar uma funcionalidade.

Uma condição crítica pausa a expansão e desencadeia análise. Não se tenta corrigir com limpeza massiva de dados.

## 9. Reversão e recuperação

Desactivar uma funcionalidade significa bloquear novas operações, não apagar dados existentes.

Procedimento:
1. Desligar a feature flag do grupo ou domínio afectado.
2. Confirmar que não existem operações em estado de resolução.
3. Preservar os documentos e o ledger.
4. Exportar os IDs de correlação e erros relevantes.
5. Corrigir o código em ambiente isolado.
6. Reexecutar testes e verificar os invariantes.
7. Reabilitar primeiro num grupo de teste.

Não usar:
- remoção em massa de documentos;
- reset de coleções;
- alteração manual de XP sem ledger;
- conversão automática dos campos do Tico Pets;
- limpeza de backups ou dados do utilizador;
- substituição da sessão WhatsApp como forma de resolver erros de jogo.

Se houver migração futura, deverá ter dry-run, contagem antes/depois, relatório de diferenças, idempotência, cópia de segurança e rollback testado.

## 10. Lotes de implementação e estado

| Lote | Escopo | Estado |
|---|---|---|
| A | Catálogo estático e regras puras de progressão | **Concluído localmente** |
| B | Modelos Creature e CreatureCollection | **Concluído localmente** |
| C | Bestiário e consultas em modo de leitura | **Concluído localmente** |
| D | Encontros persistentes e captura | **Concluído localmente** |
| E | XP individual, treino, pontos e ledger de criatura | **Concluído localmente**; XP do Explorador, missões e economia pendentes |
| F | Companheiro, equipa e gestão inicial de técnicas | **Concluído localmente**; aprendizagem adicional e balanceamento pendentes |
| G | Batalha PvP persistente | **Concluído localmente**; balanceamento final, recompensas e piloto pendentes |
| H | Política central de activação, pré-check, checklist de prontidão e avaliação de pausa/limites | **Concluído localmente**; piloto real pendente |

Um lote só é concluído quando código, testes, validação global, revisão de diferenças e documentação estão aprovados.

## 11. Checklist antes de qualquer piloto

- [ ] Fórmulas e espécies aprovadas para o ciclo piloto.
- [ ] Modelos e índices testados em MongoDB isolado.
- [ ] Feature flag desligada por padrão e validada por grupo.
- [ ] Identidade PN/LID e propriedade cobertas por testes.
- [ ] Ledger e recuperação após falha aprovados.
- [ ] Regressão de Tico Pets, PetSpawn e CarteiraGrupo aprovada.
- [ ] Cartões Tico validados em mensagens curtas, longas e interactivas.
- [ ] Fallback textual testado quando imagens ou Native Flow falham.
- [ ] Backups confirmados e rollback ensaiado.
- [ ] Administradores do grupo piloto informados.
- [ ] Métricas e condições de pausa activas.
- [ ] Nenhuma migração automática do legado.

## 12. Relatório desta etapa

### Lotes A–H concluídos localmente

- A–C: catálogo, progressão pura, modelos Creature/Collection, consultas, cartões Tico e resolução central PN/LID.
- D: encontros persistentes, reservas, captura idempotente, recuperação de indivíduos e comandos com allowlist.
- E: sessões de treino, ledger de recompensas, crédito idempotente de XP, recuperação de falhas, pontos de desenvolvimento e comandos curtos de progressão.
- F: equipa de até três IDs, companheiro principal dentro da equipa, alterações por CAS, catálogo inicial de técnica básica e assinaturas, gestão de técnicas aprendidas/equipadas e captura de novos indivíduos com duas técnicas iniciais.
- G: modelo CreatureBattle, reservas exclusivas por participante/grupo, convites com expiração, snapshots de equipas, motor determinístico, turnos com acções ocultas, timeout/inactividade, desistência imediata, histórico e comandos PvP.
- Tico Pets, PetSpawn, CarteiraGrupo e `src/services` permanecem fora das alterações deste lote.

### Validação final

| Bateria | Resultado |
|---|---:|
| `npm run test:creatures` | 198/198 |
| `npm run test:creatures:integration` | 7/7 |
| `npm run test:progressao` | 12/12 |
| `npm run test:pet-spawn` | 3/3 |
| **Total** | **220/220** |

`npm run check`: **764 ficheiros, 728 JavaScript e 7 JSON; zero falhas de sintaxe, JSON ou marcadores**. `git diff --check`: sem erros; apenas avisos de conversão LF/CRLF.


### Registo específico do Lote F

- Equipa e companheiro usam apenas IDs de indivíduos que pertencem ao mesmo explorador e grupo.
- O limite é de três membros; não há duplicação de documentos. Remover o companheiro da equipa limpa também a referência principal na mesma operação.
- As operações da equipa usam a revisão da coleção para evitar sobrescritas concorrentes. O equipamento de técnicas usa xp e progressionRevision da criatura como compare-and-set.
- Novas capturas recebem a técnica básica e a técnica-assinatura da espécie. Não há migração automática das criaturas capturadas antes desta implementação.
- O catálogo contém apenas técnica básica e assinaturas por espécie. As técnicas aprendíveis adicionais e os seus efeitos de combate continuam pendentes de aprovação.
- Os comandos curtos são aceites com os cinco prefixos existentes; os menus e mensagens de ajuda apresentam sempre o prefixo !. Comandos em conflito com o legado, como explorar, capturar, treinar e resgatar, não foram redefinidos.
- Tico Pets, PetSpawn, CarteiraGrupo e src/services permanecem fora do escopo alterado. Nenhuma ligação a MongoDB real, criação de índices, piloto, reinício, commit, push ou deploy foi realizada.


### Registo específico do Lote G

- CreatureBattle guarda snapshots de combate, convites, acções, prazos, histórico, resultados e revisão. O índice parcial reserva cada participante a uma única batalha activa por grupo.
- A equipa é validada a partir da colecção e fotografada no início; Vigor e efeitos são temporários da sessão. Não se alteram XP, nível, saúde ou cuidados da criatura.
- Convite: dois minutos. Turno: 60 segundos. As escolhas permanecem ocultas até ambas as submissões. A resolução é determinística e reivindicada por estado/turno antes da escrita.
- Duplicações de desafio e de acção são protegidas por requestId/actionId e actualizações condicionais. Convites expirados também libertam a vaga ao criar um novo desafio.
- A flag TICO_CREATURES_BATTLE_ENABLED está desligada por padrão e requer a allowlist TICO_CREATURES_BATTLE_GROUPS. Convites e prazos são processados sob procura/consulta; não há scheduler automático.
- Não são concedidos XP, Prata, itens, classificação nem recompensas PvP. Os parâmetros de dano, cooldown e efeitos são provisórios.
- A Fase 10 validou o modelo e os índices de batalha, mais a persistência de uma ronda PvP e protecção CAS contra acções duplicadas, numa base MongoDB standalone isolada. Não houve ligação à base de produção, replica set, piloto, migração, reinício do bot, commit, push ou deploy. O duelo/corrida do Tico Pets e src/services permanecem fora das alterações.
### Registo da integração isolada — Fase 10

- MongoDB 9.0.8 isolado em `127.0.0.1:27018`, base exclusiva `tico_creatures_it_20261216`; a instância do serviço em 27017 permaneceu intocada.
- `npm run test:creatures:integration`: **7/7** — índices, unicidade, ledger concorrente, encontros, captura idempotente e batalha persistida.
- A instância temporária foi encerrada e o directório temporário removido depois dos testes.
- O relatório detalhado está em [10 — Integração Isolada](10-integracao-isolada.md).

### Registo específico do Lote H

- As quatro famílias de flags foram centralizadas em `src/utils/games/tico-creatures/ativacao.js`, preservando os nomes das variáveis de ambiente e os wrappers chamados pelos handlers.
- A segunda validação das flags está implementada nos próprios serviços de exploração/captura, progressão, equipa/técnicas e batalha; testes comprovam a recusa antes do acesso à persistência.
- A política exige flag exactamente `true`, JID de grupo válido e correspondência na allowlist própria. Entradas inválidas ou duplicadas bloqueiam a funcionalidade.
- `npm run check:creatures-pilot` lê a configuração local e apresenta apenas estados e contagens; não inicia o bot, não envia mensagens e não abre MongoDB.
- `src/utils/games/tico-creatures/piloto.js` implementa 12 portões de prontidão e um avaliador de indicadores. Incidentes críticos ou limites ultrapassados pedem pausa; sem métricas e limites completos a expansão fica bloqueada.
- Os limites de monitorização não têm valores padrão aprovados. Os números usados nos testes são sintéticos e não constituem parâmetros de produção.
- O avaliador recebe snapshots agregados; ainda não existe colector ou armazenamento de métricas ligado aos serviços.
- Na execução local de 16/12/2026, as quatro funcionalidades estavam desligadas e as quatro allowlists vazias.
- Nenhum grupo foi activado e nenhum piloto foi iniciado. A única ligação MongoDB foi à instância standalone isolada da Fase 10; a base de produção e o serviço em 27017 não foram usados. Não houve migração, reinício do bot, commit, push ou deploy.

### Ainda não realizado

- Replica set isolado, matriz de índices/concorrência ampliada e testes de indisponibilidade, reinício forçado e recuperação de operações em curso.
- Scheduler automático, esferas especiais e ledger de inventário.
- XP do Explorador, missões, Prata, recompensas PvP e temporadas.
- Aprendizagem de técnicas adicionais por nível, transformação, recompensas PvP, classificação e combate PvE.
- Colector e armazenamento de métricas em execução, activação por grupo, piloto, migração, reinício, commit, push ou deploy.

## 13. Próximo passo técnico

Os lotes técnicos A–H e a primeira fatia de integração isolada estão concluídos. O próximo passo é testar replica set, falhas/reinícios e recuperação, ampliar a matriz de persistência, ligar telemetria e ensaiar backup/rollback antes de aprovar formalmente as regras e decidir qualquer piloto. A batalha continua desligada por padrão; não houve activação de funcionalidades nem scheduler de fundo.

**Regra final de lançamento:** nenhuma funcionalidade fica activa apenas porque o código existe. Primeiro deve passar pelos portões de qualidade, depois por um piloto controlado e só então por uma expansão gradual.