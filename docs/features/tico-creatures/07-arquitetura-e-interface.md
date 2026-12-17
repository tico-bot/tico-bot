# Tico Creatures — Etapa 7: Arquitetura e Interface

**Documento:** 07 — Arquitetura e Interface  
**Versão:** 0.1 (proposta técnica)  
**Estado:** arquitectura documentada; Lotes A–G implementados localmente em parte dos domínios, sem integração a MongoDB real ou activação em produção  
**Dependências:** Etapas 1–6, ainda sujeitas a validação  
**Escopo:** organização de módulos, persistência, modelos, índices, serviços de domínio, identidade, comandos, cartões WhatsApp, segurança, compatibilidade e migração.  
**Fora do escopo desta etapa:** criação de índices em MongoDB real, migração, activação em produção, implantação e mudanças nos serviços legados.

---

## 1. Objetivo

Converter as regras das Etapas 1–6 numa arquitetura que possa ser implementada por partes, testada isoladamente e integrada ao Tico Bot sem reescrever o Tico Pets legado.

A arquitetura deve manter a separação entre catálogo, indivíduos, coleção, encontros, combate, progressão e recompensas. A camada de interface não pode calcular regras de jogo nem conceder recompensas; deve apenas apresentar resultados confirmados pelo domínio.

Princípio central:

> O Tico Creatures terá dados próprios e regras próprias, mas utilizará a infraestrutura transversal que o Tico já possui — identidade, mensagens, persistência, configuração e tratamento de comandos — sem duplicar esses sistemas.

## 2. Diagnóstico técnico do projeto atual

A leitura do repositório confirmou os seguintes pontos relevantes:

| Área | Situação existente | Consequência arquitetural |
|---|---|---|
| Entrada WhatsApp | Router e handlers existentes | O novo RPG deve entrar como domínio separado, sem substituir o fluxo geral de mensagens |
| Identidade | Há resolução de identidade canónica e aliases PN/LID | Todas as operações devem usar a camada existente; não comparar somente o JID bruto |
| Mensagens | Tico Messages centraliza cartões, feedback, decoração de socket e Native Flow | Tico Creatures deve reutilizar esta infraestrutura |
| Fachadas | utils/mensagens.js e handlers/diversao/tico-ui.js preservam caminhos antigos | Não importar ou alterar APIs internas sem necessidade |
| Tico Pets | pets.js concentra catálogo legado, coleção, captura, cuidados e competições | O código antigo deve permanecer isolado e funcional |
| Persistência de pets | CarteiraGrupo e PetSpawn persistem carteira, coleção e spawn legado | Os novos indivíduos e encontros não devem reutilizar esses campos |
| Economia | CarteiraGrupo mantém Prata e outros valores por jogador/grupo | Não criar uma carteira nem moeda paralela |
| Missões | O sistema atual usa estado no perfil e resgate de Prata | Progresso de Tico Creatures deve ter IDs e estado separados |
| Testes | Node.js Test Runner com testes por domínio | Cada módulo novo deve receber testes unitários e de integração |

### 2.1 Infraestrutura visual identificada

O padrão visual oficial está implementado em Tico Messages:

- Moldura compacta com o formato **┏━ TÍTULO ━┓**.
- Linhas de corpo identificadas pelo símbolo **┋**.
- Ornamento característico **⋆｡𖦹°⭒✦⭒°𖦹｡⋆**.
- Títulos e secções com hierarquia visual.
- Feedbacks de sucesso, erro, aviso e informação.
- Normalização de cartões antigos e protecção contra molduras duplicadas.
- Preservação de conteúdos que não devem ser reformatados.

O Tico Pets já possui um formatador próprio em pets.js, que utiliza o Tico Messages. Tico Creatures seguirá a mesma identidade, mas terá funções de apresentação próprias para o novo RPG.

## 3. Princípios obrigatórios da arquitetura

1. Nenhum novo módulo pode escrever diretamente nos campos pet, pets, petTraining ou petShelter do Tico Pets.
2. Uma espécie é uma definição estática do catálogo; um indivíduo é um documento persistente.
3. A coleção é uma consulta de indivíduos pertencentes ao jogador; não deve copiar os documentos das criaturas.
4. O companheiro e a equipa guardam referências a IDs de indivíduos.
5. O domínio calcula resultados; handlers apenas validam a entrada, chamam o caso de uso e apresentam o resultado.
6. A mesma regra matemática deve existir numa única função testável.
7. A identidade do jogador deve ser resolvida pela infraestrutura do Tico.
8. Toda operação que altere coleção, captura, XP, itens, combate ou recompensas deve suportar repetição segura.
9. Nenhuma ação interativa pode ser considerada válida apenas porque o texto de um botão ou callback parece correto.
10. As mensagens devem reutilizar o padrão Tico Messages e funcionar também em texto simples quando Native Flow ou imagens não estiverem disponíveis.
11. A arquitetura deve permitir coexistência temporária entre o Tico Pets e Tico Creatures.
12. A Etapa 7 não autoriza migração destrutiva, publicação nem activação automática de novas funcionalidades.

## 4. Organização de diretórios proposta

A estrutura abaixo é o destino recomendado. Nem todos os ficheiros devem ser criados ao mesmo tempo. Cada lote deverá acrescentar apenas os módulos necessários à funcionalidade em desenvolvimento.

| Caminho | Responsabilidade |
|---|---|
| src/config/tico-creatures/ | Catálogo estático, afinidades, raridades e definições de técnicas |
| src/models/games/tico-creatures/ | Modelos Mongoose exclusivos do novo RPG |
| src/utils/games/tico-creatures/ | Regras puras: XP, níveis, atributos, afinidades, dano, captura e validações |
| src/handlers/diversao/tico-creatures/ | Entrada dos comandos, apresentação e integração com WhatsApp |
| tests/handlers/diversao/tico-creatures/ | Testes dos handlers e da apresentação |
| tests/models/games/tico-creatures/ | Testes de esquema, índices e operações de persistência |
| tests/utils/games/tico-creatures/ | Testes determinísticos das regras de domínio |

### 4.1 Limites entre camadas

**Configuração e catálogo**
- Não acedem ao MongoDB.
- Não contêm estado de jogadores.
- Usam IDs técnicos estáveis.
- São validados no arranque de testes.

**Modelos**
- Definem esquemas, índices, validações persistentes e operações atómicas de baixo nível.
- Não enviam mensagens WhatsApp.
- Não contêm textos de apresentação.
- Não calculam a lógica completa de combate ou recompensas.

**Domínio**
- Contém fórmulas e transições de estado determinísticas.
- Não importa Baileys, socket, handlers ou ficheiros de sessão.
- Recebe dados e devolve resultados; não envia mensagens.

**Handlers**
- Extraem argumentos, resolvem o remetente e o grupo, aplicam permissões e invocam operações.
- Não duplicam fórmulas.
- Não alteram diretamente o estado de jogo em vários modelos sem uma operação de domínio/persistência definida.
- Enviam a resposta através dos mecanismos do Tico.

**Apresentação**
- Formata dados recebidos; não calcula XP, dano, raridade, chances ou resultados.
- Não concede recompensas nem altera documentos.
- Escapa e limita valores dinâmicos antes de os inserir em texto WhatsApp.

## 5. Catálogo estático de espécies e técnicas

O catálogo inicial deverá residir em configuração versionada, não numa coleção por jogador.

### Estrutura lógica de uma espécie

| Campo | Regra |
|---|---|
| speciesId | ID estável, obrigatório e único |
| catalogNumber | Número de referência |
| name | Nome oficial apresentado |
| affinityId | Uma afinidade primária no primeiro lançamento |
| rarityId | Categoria de raridade |
| habitatIds | Habitats associados |
| baseStats | Vigor, Ataque, Defesa e Agilidade |
| signatureTechniqueId | Técnica-assinatura |
| learnableTechniqueIds | Técnicas que pode aprender |
| forms | Formas e caminhos aprovados |
| assetKey | Chave da arte, sem depender de caminho de ficheiro recebido do utilizador |
| catalogVersion | Versão do catálogo |

### Regras

- Os 12 IDs propostos na Etapa 2 permanecem provisórios.
- O catálogo deve verificar que cada espécie tem exatamente 200 pontos-base.
- A soma dos atributos deve ser verificada por teste automatizado.
- IDs aprovados e publicados não podem ser reutilizados.
- Mudanças posteriores de equilíbrio devem ter versão e histórico.
- Uma imagem ausente nunca deve quebrar a ficha: a apresentação tem fallback de texto.
- Os personagens do Acervo Clássico não são entradas deste catálogo.

### Técnicas

Técnicas também devem ser definições estáticas com IDs estáveis. Cada técnica guarda afinidade, categoria, poder, prioridade, cooldown, efeito, duração e regras de alvo. O texto de nome ou descrição nunca será interpretado como lógica executável.

## 6. Modelos MongoDB propostos

Os nomes abaixo são nomes de domínio propostos. A definição final dos esquemas só ocorrerá durante a implementação, depois de confirmação das regras.

### 6.1 Creature

Um documento por indivíduo capturado ou obtido.

Campos conceituais:

| Grupo | Campos |
|---|---|
| Identidade | creatureId, speciesId, ownerKey, groupId |
| Apresentação | nickname |
| Origem | capturedAt, encounterId, habitatId, acquisitionMethod |
| Crescimento | level, xp, allocatedStats, xpRewardReceipts, progressionRevision |
| Aptidões | allocatedStats, trainingFocus |
| Relação | bond, temperamentId |
| Forma | currentFormId, evolutionHistory |
| Técnicas | `!tecnicas <número> [equipar|retirar] <posição>` | Consultar, equipar e retirar técnicas aprendidas; implementado no Lote F |
| Cuidados | careState |
| Integridade | schemaVersion, createdAt, updatedAt |

Regras:
- creatureId é imutável e único.
- speciesId deve existir no catálogo.
- ownerKey é a identidade canónica do jogador.
- groupId delimita a coleção do primeiro lançamento.
- Vigor de combate é estado da batalha, não saúde de cuidados.
- level e xp devem manter consistência através de uma única função de domínio.
- Não duplicar o mesmo indivíduo em campos de coleção e companheiro.

Índices propostos:
- unique(creatureId);
- (ownerKey, groupId, createdAt);
- (ownerKey, groupId, speciesId);
- (ownerKey, groupId, level).

### 6.2 CreatureCollection

Um documento por jogador e grupo, responsável pela composição da coleção ativa.

Campos conceituais:
- ownerKey;
- groupId;
- companionCreatureId;
- teamCreatureIds, máximo de três;
- revision;
- updatedAt.

Índice principal: unique(ownerKey, groupId).

A lista completa da coleção será consultada em Creature por ownerKey + groupId. O documento CreatureCollection guarda apenas a seleção de companheiro e equipa. Isso evita repetir a lista inteira de criaturas e reduz conflitos de atualização.

Regras:
- companionCreatureId tem de pertencer à coleção.
- teamCreatureIds não pode conter duplicados.
- O companheiro ocupa um dos lugares da equipa.
- A validação de propriedade deve ocorrer antes de actualizar a escalação.
- Alterações concorrentes devem usar revision ou compare-and-set.

### 6.3 CreatureEncounter

Um registo persistente por encontro selvagem.

Campos conceituais:
- encounterId;
- groupId;
- habitatId;
- speciesId;
- rarityId;
- state;
- spawnedAt e expiresAt;
- attemptsUsed;
- reservedBy e reservedAt;
- resolvedAt;
- version.

Estados propostos: ACTIVE, RESERVED, CAPTURED, ESCAPED e EXPIRED.

Índices:
- unique(encounterId);
- (groupId, state, expiresAt);
- índice parcial para a política de encontro ativo por grupo, caso a implementação mantenha somente um encontro ativo no grupo.

A regra final de unicidade deve ser compatível com a política de spawn aprovada na Etapa 3. A expiração deve ser processada por condição de data, não depender apenas de TTL do MongoDB, pois a transição precisa de actualizar o estado e preservar o histórico.

### 6.4 CreatureBattle

Um documento por sessão de batalha.

Campos conceituais:
- battleId e groupId;
- challengerKey e opponentKey;
- teamCreatureIds por participante;
- activeCreatureIds;
- vigor atual e máximo por combatente;
- turnNumber;
- actionsSubmitted;
- turnDeadline;
- state;
- winnerKey ou resultado;
- history resumido;
- rewardSettlementStatus;
- createdAt, updatedAt e finishedAt.

Estados base continuam os da Etapa 5: INVITED, TEAM_SELECTION, ACTIVE, WAITING_ACTIONS, RESOLVING, FINISHED, CANCELLED e EXPIRED.

Índices:
- unique(battleId);
- (groupId, state, turnDeadline);
- (groupId, challengerKey, createdAt);
- (groupId, opponentKey, createdAt).

Ações devem ser gravadas com ID único e número do turno. A mesma ação não pode ser aplicada duas vezes. O motor de batalha deve operar sobre um estado consistente e não sobre objetos mantidos apenas em memória.

### 6.5 ExplorerProgress

Um documento por Explorador e grupo.

Campos conceituais:
- ownerKey;
- groupId;
- explorerXp;
- rankId;
- discoveredHabitatIds;
- registeredSpeciesIds;
- achievementIds;
- createdAt e updatedAt.

Índice: unique(ownerKey, groupId).

Patente é calculada pela função de progressão a partir do XP acumulado. O valor armazenado pode funcionar como cache, mas a função de domínio é a fonte de verdade.

Descobertas são persistentes e não desaparecem quando o jogador fica ausente.

### 6.6 CreatureMissionState

Um documento por Explorador, grupo e período.

Campos conceituais:
- ownerKey;
- groupId;
- periodType (daily ou weekly);
- periodKey;
- missions;
- progress;
- completedAt;
- claimedAt;
- schemaVersion.

Índice único: (ownerKey, groupId, periodType, periodKey).

Missões narrativas permanentes podem usar um registo de progresso separado ou uma secção com IDs persistentes, mas não devem ser misturadas com a rotação diária.

### 6.7 CreatureRewardLedger

Registo central de recompensas atribuídas.

Campos conceituais:
- rewardId;
- sourceType;
- sourceId;
- rewardType;
- ownerKey;
- groupId;
- creatureId, quando aplicável;
- amount;
- periodKey;
- status;
- createdAt;
- appliedAt;
- periodSlot;
- lastError e schemaVersion.

Índice unique(rewardId).

O rewardId deve ser determinístico a partir da origem, alvo e tipo de recompensa, para que reenvios do mesmo evento cheguem à mesma chave. Um índice adicional deve impedir duas recompensas equivalentes para a mesma origem e alvo, mesmo que um handler gere duas solicitações.

Estados propostos: PENDING, APPLIED e FAILED_RETRYABLE. A estratégia de recuperação deverá ser testada contra falha entre cada escrita.

### 6.8 Inventário e Prata

- Não criar nova carteira de Prata.
- Não duplicar o saldo que já existe em CarteiraGrupo.
- O inventário específico do RPG só deve ser modelado quando os itens e materiais da primeira versão forem aprovados.
- Não alterar o formato atual de inventário sem estudo de compatibilidade.
- Recompensas de Prata, se aprovadas, devem usar a API de carteira existente e o ledger para impedir duplicação.

### 6.9 CreatureTrainingSession

Sessão persistente de treino associada a um `creatureId`, proprietário e grupo. Regista foco, início, prazo de conclusão e estados `RUNNING`, `COMPLETED` e `CLAIMED`. Um índice parcial único por criatura com `activeSlot=true` impede sessões abertas concorrentes. O resgate é associado a um `rewardId` no `CreatureRewardLedger`; o prazo e a libertação da vaga são confirmados por actualização condicional.

**Estado local do Lote E:** `CreatureTrainingSession` e `CreatureRewardLedger` foram implementados e testados por esquemas; os índices estão declarados no código, não foram criados numa base MongoDB real.

## 7. Identidade, propriedade e isolamento

A primeira versão respeita a propriedade dentro do grupo, tal como definido na Etapa 4.

Toda operação deve resolver:
1. JID bruto do remetente;
2. identidade canónica do jogador com o utilitário existente;
3. ID do grupo;
4. propriedade do indivíduo ou progresso;
5. permissão necessária à ação.

### Regras obrigatórias

- Nunca confiar em ownerKey enviado pelo utilizador ou em payload de botão.
- Nunca usar apelido como identificador.
- Nunca aceitar creatureId sem verificar ownerKey e groupId.
- Não aceitar transferência entre grupos nesta primeira versão.
- Não cruzar indivíduos de grupos distintos numa batalha.
- A resolução PN/LID deve acontecer antes de pesquisar documentos de propriedade.
- Operações de administrador, como manutenção de encontros globais, devem continuar sujeitas à verificação de administrador já usada pelo Tico.

## 8. Operações e fluxos de domínio

A execução de uma ação deve seguir uma sequência previsível:

1. Handler recebe mensagem ou interação.
2. Handler interpreta o comando e valida o formato.
3. Camada de identidade resolve jogador e grupo.
4. Permissões e propriedade são verificadas.
5. Caso de uso carrega os documentos necessários.
6. Regra de domínio valida estado e pré-condições.
7. Persistência aplica atualização atómica e versão.
8. Ledger regista a recompensa ou o efeito, quando aplicável.
9. O resultado confirmado é convertido em apresentação.
10. Handler envia a mensagem pelo socket Tico.

Nenhuma mensagem de sucesso pode ser enviada antes da persistência ser confirmada.

### 8.1 Captura

- Consultar um encontro ACTIVE e não expirado.
- Reservar o encontro de forma atómica.
- Validar tentativa, limite e ferramenta de captura.
- Calcular a probabilidade usando a regra central da Etapa 3.
- Persistir a tentativa sem apagar antecipadamente o encontro.
- Em sucesso, criar um indivíduo com creatureId único e adicionar a propriedade à coleção.
- Em falha, actualizar tentativas e estado; o encontro só termina segundo a máquina de estados aprovada.
- Repetição do mesmo pedido não pode criar duas criaturas.
- Falha de infraestrutura não consome tentativa.

### 8.2 Coleção e equipa

- Consultar indivíduos por ownerKey e groupId.
- Seleccionar por creatureId, com número de listagem apenas como atalho de interface.
- Validar que companheiro e equipa são referências a indivíduos pertencentes ao jogador.
- Actualizar companionCreatureId e teamCreatureIds numa única operação condicionada por revision.
- Não copiar o documento da criatura para dentro da coleção.
- Alteração de apelido não modifica speciesId nem creatureId.

### 8.3 Progressão e recompensas

- Toda recompensa parte de um evento validado e recebe um `rewardId` determinístico.
- No Lote E, o crédito de XP da criatura usa compare-and-set sobre `xp` e `progressionRevision`, adicionando o recibo no mesmo documento.
- O ledger transita entre `PENDING`, `APPLIED` e `FAILED_RETRYABLE`; uma repetição encontra o recibo e não credita XP novamente.
- O treino usa sessão persistente, prazo de conclusão e slot diário único por criatura.
- Os slots diários e as datas usam `America/Sao_Paulo`.
- A estratégia local evita depender de transacções MongoDB, mas ainda precisa de teste de integração num MongoDB isolado.
- XP do Explorador, missões, Prata e recompensas de batalha continuam por implementar.

### 8.4 Combate

- Criar sessão INVITED após validação dos participantes.
- Aceitar e reservar equipas válidas.
- Persistir a sessão antes de abrir o primeiro turno.
- Cada ação contém battleId, turnNumber, participantKey e actionId.
- Não expor a ação do oponente antes de ambos submeterem, ou de o turno terminar.
- Resolver ações numa função determinística da Etapa 5.
- Persistir o resultado do turno antes de enviar o resumo.
- Ao terminar, emitir recompensas com rewardId por batalha, participante e indivíduo elegível.
- O resultado não pode ser aplicado outra vez se o processo reiniciar.

## 9. Concorrência, idempotência e recuperação

Todos os fluxos que alteram estado devem ter:
- identificador de operação;
- filtros de estado esperado;
- versão ou condição de concorrência;
- resultado persistido;
- chave de idempotência;
- comportamento claro para repetição.

### Casos críticos

| Cenário | Comportamento esperado |
|---|---|
| Dois jogadores tentam capturar o mesmo encontro | Apenas uma reserva válida |
| Jogador repete o comando de captura | Não cria dois indivíduos |
| Resgate de treino repetido | XP aplicado uma vez |
| Dois pedidos de alteração da equipa | Uma escrita vence; a outra recebe estado actualizado |
| Dois envios da mesma ação de batalha | Um único actionId é aceite |
| Bot reinicia no meio do turno | Sessão é recuperada pelo estado persistido |
| Recompensa falha entre documentos | Fica recuperável sem duplicar concessão |
| Interação chega depois de expirar | Não altera o estado |
| Duas instâncias recebem o mesmo evento | Índices e updates condicionais protegem o estado |

Timers e caches em memória podem melhorar a experiência, mas nunca podem ser a única fonte de verdade de encontros, batalhas, cooldowns de recompensa ou missões.

## 10. Comandos propostos e permissões

Os nomes são candidatos; os comandos assinalados como implementados já estão registados no Router.

| Área | Comando | Operação/estado |
|---|---|---|
| Exploração | `!terralume`, `!encontro` | Consultar encontro persistente; implementado |
| Expedição | `!expedicao` | Criar encontro como administrador; implementado, allowlist obrigatória |
| Captura | `!sintonizar` | Tentar capturar o encontro; implementado |
| Bestiário | `!dex (!bestiario alias)` | Consultar catálogo; implementado |
| Coleção | `!criaturas` | Listar indivíduos; implementado |
| Ficha | `!ver <número> (!criatura alias)` | Consultar indivíduo; implementado |
| Treino | `!treino <número> [foco]` | Iniciar treino de criatura; implementado |
| Resgate | `!treino <número> resgatar` | Resgatar XP do treino; implementado |
| Desenvolvimento | `!atributos <número> <atributo> [quantidade]` | Distribuir pontos de desenvolvimento; implementado |
| Progresso | `!progresso <número>` | Consultar XP, nível, pontos e treino; implementado |
| Equipa | `!equipe, !equipe add <número>, !equipe rm <número>` | Consultar e alterar equipa; implementado no Lote F |
| Companheiro | `!companheiro <número>` | Seleccionar o companheiro entre os membros da equipa; implementado no Lote F |
| Técnicas | `!tecnicas <número> [equipar|retirar] <posição>` | Consultar, equipar e retirar técnicas aprendidas; implementado no Lote F |
| Explorador | `!explorador` | Consultar patente e XP; futuro |
| Missões | `!missoescriatura` | Consultar missões; futuro |
| Desafio PvP | `!desafiocriatura @pessoa` | Enviar convite; implementado no Lote G |
| Convite | `!aceitarbatalha <código>`, `!recusarbatalha <código>` | Aceitar/recusar convite; implementado no Lote G |
| Estado da batalha | `!batalha [código]` | Consultar sessão e última ronda; implementado no Lote G |
| Acção de combate | `!tecnica <posição>`, `!guardar`, `!trocarcriatura <posição>` | Submeter acção do turno; implementado no Lote G |
| Encerramento | `!desistirbatalha` | Desistir da sessão; implementado no Lote G |
| Histórico PvP | `!historicojogos` | Consultar partidas anteriores; implementado no Lote G |

`!explorar`, `!treinar` e `!resgatar` continuam reservados aos comandos legados do Tico Bot/Tico Pets. Não foram redefinidos.


Os comandos Tico Creatures reconhecem os cinco prefixos existentes: ponto (.), barra (/), exclamação (!), cardinal (#) e vírgula (,). Independentemente do prefixo recebido, toda a ajuda, os menus e os exemplos de comando apresentam sempre o prefixo de exclamação.

Nesta fase, !explorar, !capturar, !treinar, !resgatar, !duelo e !corrida permanecem reservados aos comandos antigos do Tico Bot/Tico Pets; !status e !pontos permanecem reservados a outros módulos. Estes nomes não foram redefinidos pelo Tico Creatures.

### Regras de registo no Router

- Preferir um único dispatcher de Tico Creatures que encaminha para handlers menores.
- Matching exacto e aliases explícitos; evitar prefixos ambíguos.
- O dispatch só consome o comando quando o reconhece.
- A ordem relativa de handlers existentes deve permanecer inalterada.
- Os comandos antigos do Tico Pets não devem ser retirados nem redefinidos nesta etapa.
- Native Flow é complemento, nunca única forma de jogar.

## 11. Identidade visual e estilo Tico nas mensagens

**Este requisito é obrigatório em todos os comandos e estados.** A interface não deve parecer um conjunto de respostas genéricas independentes.

### 11.1 Regras visuais

- Usar os cartões, ornamentos e cabeçalhos compactos já definidos pelo Tico Messages.
- Não criar uma segunda moldura global.
- Título curto e específico da operação.
- Dados em secções pequenas com rótulos claros.
- Emoji devem indicar a natureza da informação; não substituir o texto.
- Nomes de criaturas, afinidade, raridade, nível e recompensa devem ter hierarquia visual consistente.
- Valores dinâmicos precisam de ser limpos antes de integrar o texto.
- Mensagens de erro devem explicar o que aconteceu e como corrigir.
- Respostas curtas podem utilizar o cartão compacto.
- Fichas, batalhas e listas longas podem utilizar cartões com secções.
- A mesma mensagem deve ser legível quando citada, encaminhada ou recebida num cliente com suporte limitado a formatação.
- Não repetir cabeçalho genérico TICO BOT dentro dos cartões.
- Não aplicar uma segunda decoração ao conteúdo que já foi formatado.

### 11.2 Exemplos de apresentação

Os exemplos são modelos de interface, não resultados reais de jogo.

**Encontro:**

┏━ 🌿 UMA CRIATURA SURGIU! ━┓
┋• Espécie: Cendril
┋• Afinidade: Chama
┋• Raridade: Comum
┋• Habitat: Campos de Braseiro
┋
┋✧ O QUE FAZER ✧
┋• Use !sintonizar para tentar a captura.
┋• O encontro tem um prazo limitado.
┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Ficha:**

┏━ 📖 FICHA DA CRIATURA ━┓
┋• Nome: Cendril
┋• Espécie: Cendril
┋• Afinidade: Chama
┋• Nível: 10
┋
┋✧ ATRIBUTOS ✧
┋• Vigor: 50
┋• Ataque: 65
┋• Defesa: 40
┋• Agilidade: 45
┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Batalha:**

┏━ ⚔️ BATALHA — TURNO 03 ━┓
┋• Companheiro: Cendril
┋• Vigor: 34 / 50
┋• Adversário: Lutrim
┋
┋✧ A TUA VEZ ✧
┋• Escolhe uma técnica, guarda ou troca.
┋• A escolha fica oculta até os dois confirmarem.
┋⏳ Tempo restante: 60 segundos.
┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Recompensa:**

┏━ ✅ PROGRESSO REGISTADO ━┓
┋• Criatura: Cendril
┋• Experiência: +12 XP
┋• Nível: 10
┋• Próximo nível: 558 / 638 XP
┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Os valores acima são ilustrativos. Os handlers devem preencher cartões apenas com os valores devolvidos pelo domínio e pela persistência.

### 11.3 Formatador inicial implementado

Foram criados:

- src/handlers/diversao/tico-creatures/mensagens.js
- tests/handlers/diversao/tico-creatures/mensagens.test.js

O módulo:
- reutiliza a formatação central de Tico Messages através da fachada existente;
- produz cartões Tico com cabeçalho compacto e ornamento oficial;
- identifica contextos de atenção, busca, ficha, combate, treino e exploração;
- preserva títulos específicos das operações;
- possui helpers para feedback e ficha de criatura;
- limpa quebras de linha, caracteres de controlo e marcadores de formatação de valores dinâmicos;
- reconhece cartões existentes para evitar decoração duplicada.

Validação actual: **6/6 testes do formatador aprovados**, além de node --check no módulo.

Limite desta entrega: o formatador está implementado e testado, mas os comandos ainda não estão ligados a ele. Essa ligação será feita à medida que os handlers e os fluxos de domínio forem implementados. Nenhum serviço central de Tico Messages foi modificado.

### 11.4 Imagens e cartões

- Cada speciesId pode apontar para um assetKey.
- Os caminhos de ficheiro são resolvidos internamente pelo catálogo, nunca fornecidos diretamente por mensagem.
- Se a arte não existir ou falhar, enviar o cartão textual.
- Uma imagem não substitui os dados essenciais da ficha.
- As imagens do Acervo Clássico não devem ser usadas automaticamente como ilustrações das espécies novas.

## 12. Menus e interações WhatsApp

Native Flow pode facilitar selecção de equipa, técnicas e itens, mas cada função deve manter alternativa por comando de texto. Os cinco prefixos existentes (., /, !, #, ,) continuam válidos no reconhecimento; os menus e mensagens apresentam sempre o prefixo !.

Regras:
- callbacks usam IDs curtos e validados, não dados completos do indivíduo;
- a operação volta a consultar propriedade, estado e prazo no servidor;
- interações expiradas devolvem uma mensagem Tico explicando como reabrir;
- o comando textual permanece disponível;
- as escolhas de batalha ficam ocultas conforme Etapa 5;
- o texto apresentado deve corresponder ao estado confirmado no MongoDB;
- payloads não podem escolher outro proprietário nem ignorar permissões;
- nenhuma opção de menu concede vantagem por si só.

## 13. Segurança e permissões

- Captura e consulta de coleção são limitadas ao grupo e ao proprietário.
- Desafios só podem envolver membros elegíveis do mesmo grupo.
- Administradores não recebem poder para modificar coleções privadas por meio de comandos comuns.
- Comandos de manutenção do catálogo ou do estado global exigem autorização administrativa explícita.
- Mensagens e nicknames são dados não confiáveis.
- IDs externos devem ser validados por formato e existência.
- Não usar nome ou texto de técnica para montar consultas MongoDB dinâmicas.
- Não permitir operadores MongoDB provenientes de input.
- Erros internos e detalhes de conexão nunca devem ser enviados ao grupo.
- Logs operacionais devem conter IDs de correlação e contexto suficiente, mas sem expor credenciais nem dados sensíveis desnecessários.

## 14. Compatibilidade com Tico Pets

Tico Pets e Tico Creatures serão sistemas paralelos até que a migração seja planeada e testada.

### Preservar integralmente

- src/handlers/diversao/pets.js;
- src/handlers/diversao/pets-rpg.js;
- utilitários petNeeds e petRpg;
- CarteiraGrupo e campos antigos;
- PetSpawn e agendadores existentes;
- inventários, acessórios, habilidades e cuidados;
- comandos, aliases e respostas do legado;
- dados de grupo, jogadores e backups.

### Não fazer

- não renomear pet para creature globalmente;
- não alterar type de personagens antigos para speciesId;
- não converter automaticamente attack/defense/speed;
- não interpretar health como Vigor de combate;
- não converter XP ou níveis antigos sem regra aprovada;
- não apagar personagens, imagens ou registos;
- não mudar a cadência dos spawns legados;
- não misturar batalhas antigas com as sessões novas.

O novo modelo pode registar acquisitionMethod = LEGACY_IMPORT numa futura migração, mas nenhuma importação acontecerá sem plano, dry-run, relatório e possibilidade de rollback.

## 15. Plano de implementação incremental

A implementação futura deve ser feita por lotes pequenos e reversíveis.

| Lote | Entrega | Critério para avançar |
|---|---|---|
| A | Catálogo estático e funções puras de progressão | **Concluído localmente** |
| B | Modelos Creature e CreatureCollection | **Concluído localmente** |
| C | Bestiário e consultas de coleção em modo leitura | **Concluído localmente** |
| D | Encontros persistentes e captura sob feature flag | **Concluído localmente** |
| E | XP individual, treino e ledger de criatura | **Concluído localmente**; XP do Explorador e missões ficam pendentes |
| F | Equipa e técnicas | **Concluído localmente**; aprendizagem adicional e balanceamento de técnicas pendentes |
| G | Batalha PvP persistente | **Concluído localmente**; balanceamento, recompensas e piloto pendentes |
| H | Piloto por grupo, monitorização e expansão gradual | Pendente; métricas, limites de pausa e rollback a validar |

Nenhum lote deve exigir a conclusão integral do seguinte. Se um teste de compatibilidade falhar, a funcionalidade nova permanece desactivada.

## 16. Testes obrigatórios

### Testes unitários
- catálogo e integridade dos IDs;
- orçamento de 200 pontos por espécie;
- curvas de XP e patentes;
- distribuição de atributos;
- captura e probabilidades;
- afinidades e cálculo de dano;
- duração e expiração de efeitos;
- transições de estados;
- geração de rewardId;
- sanitização e formatação de mensagens.

### Testes de modelos
- unicidade e índices;
- validação de speciesId;
- propriedade e isolamento por grupo;
- equipa sem duplicados e com máximo de três;
- filtros condicionais de estado;
- concorrência e compare-and-set;
- recuperação de recompensas PENDING.

### Testes de handlers e integração
- PN/LID resolve sempre o mesmo proprietário;
- comando em privado ou grupo respeita o escopo definido;
- permissões administrativas;
- comandos antigos permanecem funcionais;
- Native Flow e alternativa textual;
- imagem com fallback textual;
- repetição do mesmo evento não duplica recompensa;
- reinício durante captura ou batalha;
- não enviar sucesso antes de persistência confirmada;
- todos os cartões usam estilo Tico e não recebem moldura duplicada.

### Verificação global
- node --check nos ficheiros alterados;
- teste direccionado do domínio;
- testes de regressão de pets.js, pets-rpg.js, Tico Messages, Router e CarteiraGrupo;
- npm run check;
- git diff --check;
- estado Git antes e depois, preservando diferenças anteriores.

## 17. Critérios de aceitação da Etapa 7

A etapa de arquitetura é considerada documentada quando:

- existem fronteiras claras entre catálogo, domínio, persistência, handlers e apresentação;
- estão definidos os modelos e índices necessários;
- propriedade e contexto de grupo são explícitos;
- os fluxos de captura, progressão, batalha e recompensa têm contratos;
- concorrência e idempotência têm estratégia;
- comandos e permissões estão mapeados;
- a compatibilidade com o legado está protegida;
- o estilo Tico está especificado e existe um formatador inicial testado;
- os lotes de implementação e critérios de regressão estão definidos.

A conclusão da documentação não significa que todos os modelos, comandos e funcionalidades foram implementados.

## 18. Decisões ainda pendentes

- validar formalmente os nomes e IDs das 12 espécies;
- aprovar ou ajustar fórmulas de XP, desenvolvimento e combate;
- confirmar os requisitos de desbloqueio;
- aprovar os estados definitivos de encontros e batalhas;
- confirmar os campos finais e a política de transações da instalação MongoDB;
- definir assets finais e chaves do catálogo;
- aprovar aliases e nomes finais dos comandos;
- escolher quais lotes serão habilitados no primeiro piloto.

## 19. Próxima etapa

A **Etapa 8 — Testes e Implantação** deverá fechar as lacunas de aceitação, testar as regras com simulações e planear o lançamento controlado. A implementação funcional deve acontecer por lotes verificáveis, começando pelo catálogo estático e pelos modelos básicos, e nunca por uma migração total do Tico Pets.

**Regra final:** manter Tico Pets vivo, entregar Tico Creatures em camadas e conservar a identidade visual do Tico em cada mensagem.
