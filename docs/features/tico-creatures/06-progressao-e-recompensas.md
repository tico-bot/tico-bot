# Tico Creatures — Etapa 6: Progressão e Recompensas

**Documento:** 06 — Progressão e Recompensas  
**Versão:** 0.1 (proposta de design e balanceamento)  
**Estado:** proposta de design; curva de XP e pontos individuais implementados em funções puras, com treino e ledger de XP da criatura implementados localmente no Lote E; balanceamento continua sujeito a simulação e validação  
**Dependências:** Etapas 1–5, em estado de proposta  
**Escopo:** progressão de criaturas e Exploradores, missões, conquistas, recompensas, economia, rankings, temporadas e desbloqueio de habitats.  
**Fora do escopo desta especificação:** integração em MongoDB real, migração, activação em grupos, interface final e balanceamento empírico com jogadores reais.

---

## 1. Objetivo

Definir como o jogador progride a longo prazo, como cada criatura desenvolve as suas capacidades e como a exploração oferece objetivos e recompensas sem criar inflação, vantagens pagas ou rotinas abusivas.

A progressão deve recompensar variedade, descoberta, treino e decisões. Não deve exigir presença diária para proteger uma coleção, nem permitir que repetir indefinidamente uma ação seja a forma mais eficiente de evoluir.

Princípio central:

> A criatura cresce pela sua própria trajetória; o Explorador progride pelas descobertas e marcos da expedição; a economia continua a ser um sistema separado.

## 2. Diagnóstico dos sistemas existentes

A inspeção do código encontrou sistemas que devem ser considerados, mas não misturados automaticamente com Tico Creatures:

| Sistema atual | Comportamento observado | Decisão para Tico Creatures |
|---|---|---|
| XP e nível de CarteiraGrupo | XP e nível associados ao jogador dentro de um grupo, com fórmula e histórico próprios | Permanecem no sistema social/económico |
| XP e nível de pets legados | Cada personagem possui XP e nível, com limite atual de 100 | Não converter automaticamente para criaturas novas |
| Treino de pet | Sessão temporizada de 20 minutos e resgate de XP | Conceito pode ser reaproveitado; fórmula e identidade serão próprias |
| Missões diárias | Seis objetivos e recompensas resgatáveis em Prata | Permanecem independentes; não duplicar pagamentos |
| Carteira | Saldo de Prata isolado por jogador e grupo | Continua a ser a moeda principal, sem nova moeda na primeira versão |
| Ranking econômico | Ranking de saldo de Prata por grupo | Não representa ranking de criaturas ou de Exploradores |
| Sequência diária | Há um modelo de sequência e conquistas diárias | Pode inspirar marcos opcionais, mas não será requisito de progressão |

### 2.1 Separação obrigatória

A primeira versão terá três trilhos independentes:

1. **XP e nível da criatura:** desenvolvimento individual, de nível 1 a 100.
2. **XP e patente do Explorador:** progresso do jogador dentro do contexto de um grupo, por exploração, pesquisa e objetivos.
3. **Prata:** saldo económico já mantido pela carteira do Tico no contexto do grupo.

O XP de mensagens, quiz ou atividade social do Tico não será convertido em XP de Explorador nem em XP de criatura. A separação evita que spam de mensagens ou atividades sem relação com o RPG desbloqueiem habitats e poder de combate.

O nível do Explorador não aumenta diretamente os atributos de combate. O nível de uma criatura não concede Prata automaticamente. A Prata não compra XP, patentes, pontos de atributo ou transformações.

## 3. Progressão individual das criaturas

### 3.1 Níveis

- Nível inicial: **1**.
- Nível máximo: **100**.
- O XP é acumulado pelo indivíduo e nunca transferido para outra criatura.
- O indivíduo não perde XP ou níveis por ausência, derrota ou necessidades de cuidado baixas.
- Transformações não reiniciam o nível nem apagam XP.
- O sistema comunica o XP recebido, o nível atual e o progresso para o próximo nível.

### 3.2 Curva preliminar de XP

Proposta de XP acumulado necessário para alcançar o nível (L):

`XP_{total}(L)=35(L-1)+3(L-1)^2`

O custo para avançar do nível (L) para o seguinte é:

`XP_{próximo}(L)=6L+32`

| Nível alcançado | XP total acumulado |
|---:|---:|
| 1 | 0 |
| 2 | 38 |
| 10 | 558 |
| 20 | 1.748 |
| 30 | 3.538 |
| 50 | 8.918 |
| 75 | 19.018 |
| 100 | 32.868 |

A curva cresce de forma progressiva: o início permite perceber avanços com frequência, enquanto os níveis superiores exigem uma trajetória mais longa. O valor de **32.868 XP para o nível 100** é uma referência de balanceamento, não um compromisso definitivo.

A fórmula deve ser implementada numa única função de domínio e testada nos limites de cada nível. Nenhum handler deverá recriar a matemática localmente.

### 3.3 Pontos de desenvolvimento e atributos

A Etapa 2 fixou um orçamento-base de 200 pontos por espécie. A proposta para manter a identidade das espécies e dar controlo ao jogador é:

- A cada cinco níveis alcançados, a criatura recebe um ponto de desenvolvimento.
- São, no máximo, 20 pontos adicionais até ao nível 100.
- O jogador distribui os pontos entre Vigor, Ataque, Defesa e Agilidade.
- Cada atributo pode receber, no máximo, oito pontos adicionais.
- A distribuição pode ser consultada antes da confirmação e deve respeitar os limites.
- O orçamento-base da espécie permanece registado e imutável; os pontos individuais ficam no registo da criatura.

O nível, por si só, não aplica um bónus oculto a todos os atributos. A força adicional vem dos pontos conquistados e distribuídos. Assim, uma criatura de nível elevado pode ter uma especialização diferente de outra da mesma espécie e nível.

Os focos de treino da Etapa 4 — Potência, Guarda, Mobilidade e Equilíbrio — podem orientar recomendações e apresentação. Não devem aplicar bónus escondidos nem contrariar a distribuição que o jogador confirmou.

**Dependência:** qualquer alteração ao orçamento de 200 pontos, aos limites por atributo ou à curva de XP exige nova simulação da fórmula de dano da Etapa 5 com as 12 espécies.

### 3.4 Marcos de técnicas

Os desbloqueios preliminares são:

| Marco | Desbloqueio proposto |
|---:|---|
| Nível 1 | Técnica básica e técnica-assinatura |
| Nível 10 | Primeira técnica aprendida |
| Nível 25 | Terceiro espaço de técnica |
| Nível 40 | Quarto espaço de técnica |

O limite continua a ser quatro técnicas equipadas, conforme a Etapa 5. Os níveis não desbloqueiam automaticamente técnicas incompatíveis com a espécie. A lista de técnicas aprendíveis deverá ser validada pelo catálogo.

### 3.5 Transformações

Não haverá um requisito universal de nível para todas as transformações. Cada linha evolutiva poderá combinar nível mínimo com vínculo, missão, habitat, item ou evento, conforme definido na ficha da espécie.

Regras gerais:

- requisitos e consequências são apresentados antes da confirmação;
- nenhuma transformação pode reduzir nível ou apagar XP;
- a forma anterior e a data da mudança permanecem no histórico;
- a nova forma tem atributos e técnicas definidos no catálogo;
- uma transformação não pode ultrapassar os limites globais de equilíbrio;
- não haverá pagamento obrigatório em Prata para evoluir.

## 4. XP e patente do Explorador

A patente mede a trajetória do jogador como explorador, não a força de uma criatura. O registo é independente do XP social do grupo e deve respeitar a mesma identidade canónica usada pelo Tico.

### 4.1 Patentes preliminares

| Patente | XP de Explorador acumulado | Benefício principal |
|---|---:|---|
| Iniciante | 0 | Acesso aos habitats iniciais |
| Observador | 250 | Primeiro novo habitat |
| Rastreador | 700 | Acesso a rotas de exploração adicionais |
| Pesquisador | 1.400 | Acesso a habitat avançado e registos de pesquisa |
| Cartógrafo | 2.400 | Acesso às Grutas de Geodo e conteúdo especial |
| Guardião da Ressonância | 3.800 | Patente máxima da primeira campanha e título |

A patente é permanente. Os limites apresentados são metas iniciais para simulação e não devem ser alterados isoladamente: os valores de XP de missões e descobertas precisam de ser considerados em conjunto.

### 4.2 Fontes de XP do Explorador

| Ação válida | XP proposto | Regra |
|---|---:|---|
| Concluir missão diária | 25 | Até três missões por dia |
| Concluir missão semanal | 100 | Uma recompensa por missão e período |
| Descobrir um habitat pela primeira vez | 120 | Uma vez por perfil e habitat |
| Registar uma espécie pela primeira vez | 30 | Uma vez por perfil e espécie |
| Desbloquear conquista | 20–150 | Uma única vez por conquista |

A descoberta deve ser validada por um evento real do sistema, não por escrever o nome do habitat ou repetir um comando. A pesquisa de uma espécie exige um registo válido no catálogo.

O jogador não ganha XP de Explorador por enviar mensagens, repetir capturas sem resultado, desafiar continuamente a mesma pessoa ou permanecer online sem concluir uma atividade.

## 5. Desbloqueio de habitats

A Etapa 3 definiu seis habitats regulares e as Ruínas do Eco como local especial. A progressão proposta é:

| Acesso | Requisito | Habitat |
|---|---|---|
| Inicial | Iniciante | Campos de Braseiro |
| Inicial | Iniciante | Delta das Conchas |
| 1 | Observador | Bosque de Raízes |
| 2 | Rastreador | Serra dos Estalos |
| 3 | Pesquisador | Vale da Neblina |
| 4 | Cartógrafo | Grutas de Geodo |
| Especial | Cartógrafo + marco narrativo | Ruínas do Eco |

As Ruínas do Eco não passam a ter surgimento comum. O acesso apenas habilita a participação nos encontros especiais definidos pela Etapa 3. A disponibilidade e as condições de cada encontro continuam sujeitas às regras de raridade e de evento.

### Salvaguardas de acesso

- A patente é individual dentro do grupo, não compartilhada com todos os membros.
- O desbloqueio não depende de comprar um item.
- Um jogador não perde habitats já desbloqueados.
- Mudanças futuras na lista de regiões não podem bloquear retroativamente uma coleção.
- Uma missão narrativa pode complementar a patente, mas não deve exigir uma criatura Singular para avançar na campanha principal.

## 6. Missões

As missões transformam exploração, treino, cuidados e combate em objetivos claros. Devem existir três escalas.

### 6.1 Missões diárias

- Três objetivos por dia, escolhidos de um conjunto rotativo.
- Cada objetivo concluído concede 25 XP de Explorador. Quando o objetivo estiver explicitamente associado a uma criatura, essa criatura também poderá receber os 15 XP individuais previstos na tabela da Secção 8. As duas recompensas pertencem a trilhos diferentes e cada uma tem a sua própria chave de idempotência.
- Podem existir objetivos de exploração, pesquisa, treino, cuidado, captura ou participação em combate.
- O conjunto diário deve oferecer alternativas; não exigir que todos os jogadores tenham acesso a batalha ou a um habitat avançado.
- Objetivos não podem exigir capturar uma espécie específica de raridade elevada.
- Progresso e resgate são separados: concluir não significa pagar duas vezes.
- O período diário deve usar a função central de data/fuso horário do Tico, e não um cálculo UTC local improvisado.

Exemplos de objetivos: concluir uma expedição; concluir um treino; cuidar de uma criatura; registar uma descoberta; participar numa batalha válida; capturar uma criatura. Os alvos concretos devem ser equilibrados pela disponibilidade real de cada atividade.

### 6.2 Missões semanais

Uma missão semanal mais longa pode combinar dois ou três tipos de atividade. Recompensa proposta: 100 XP de Explorador e um recurso de progressão ou cosmético, limitado a um resgate por período.

As missões semanais não devem exigir presença em todos os dias da semana. Um jogador pode concluir o objetivo em sessões distintas.

### 6.3 Missões narrativas

As missões narrativas explicam o mundo, apresentam personagens e justificam os desbloqueios. São marcos persistentes, não tarefas que reiniciam.

Podem exigir descoberta de habitat, registo de espécie ou conclusão de uma atividade específica. Não devem exigir gastar Prata em quantidade elevada nem depender de sorte extrema.

### 6.4 Relação com as missões atuais do Tico

O comando de missões atual já possui seis objetivos diários e pode oferecer até 395 Prata se todas as recompensas forem resgatadas. Tico Creatures não deve simplesmente acrescentar outro conjunto de pagamentos monetários diários.

As missões do RPG terão progresso e recompensa próprios. Na primeira versão, a recompensa principal será XP de Explorador, progresso de coleção ou cosméticos. Qualquer recompensa em Prata deve ser excecional, limitada e avaliada no orçamento económico geral.

## 7. Conquistas e marcos permanentes

As conquistas registam feitos que não precisam de ser repetidos. Categorias propostas:

| Categoria | Exemplos |
|---|---|
| Exploração | Primeira visita a cada habitat; todos os habitats regulares descobertos |
| Pesquisa | Primeira espécie registada; conjunto de afinidades pesquisado |
| Coleção | Primeira captura; 5, 12 ou 25 indivíduos registados |
| Desenvolvimento | Primeira criatura no nível 10, 25, 50 ou 100 |
| Vínculo | Marco de vínculo com um companheiro |
| Combate | Primeira batalha válida; marcos de participação ou vitória |
| Transformação | Primeira transformação e descoberta de caminhos alternativos |

Cada conquista tem um ID permanente, critério explícito, data de desbloqueio e estado de recompensa. O sistema não pode pagar novamente se o comando de consulta for repetido.

### Recompensas preferidas

- títulos e emblemas do Explorador;
- molduras e variações cosméticas de cartões;
- registos no diário de expedição;
- itens de personalização sem vantagem de combate;
- pequenas quantidades de recursos de progressão, quando necessárias.

Conquistas não concedem bónus permanentes de dano, defesa ou captura. Os marcos de nível são registados uma vez por indivíduo.

## 8. Recompensas de atividades e prevenção de farming

As quantidades abaixo são hipóteses iniciais para teste:

| Atividade | XP de criatura proposto | Limite/condição |
|---|---:|---|
| Expedição concluída | 12 | Um evento válido por expedição; até duas recompensas por criatura/dia |
| Treino de 30 minutos | 35 | Até dois resgates por criatura/dia |
| Missão diária ligada a uma criatura | 15 | Apenas a criatura escolhida para a missão recebe o XP |
| PvP — vitória | 18 | Só indivíduos que participaram efetivamente |
| PvP — empate | 12 | Apenas batalha concluída e válida |
| PvP — derrota | 8 | Apenas batalha concluída e válida |

Os valores de treino são uma proposta nova e não substituem automaticamente o treino legado de 20 minutos. A duração e o valor devem ser simulados em conjunto com a curva de XP e a frequência de atividades.

### Regras para PvP

- A recompensa nasce do resultado persistido da sessão da Etapa 5.
- Cada batalha tem uma chave única de recompensa.
- Criaturas que nunca entraram no campo não recebem XP de participação.
- Empates técnicos, cancelamentos e erros de infraestrutura não geram recompensa.
- Uma desistência válida encerra a partida conforme a regra da Etapa 5; não deve ser usada para transferir recompensas entre contas.
- A mesma dupla de jogadores tem intervalo mínimo proposto de 12 horas entre partidas elegíveis para recompensa.
- Cada criatura recebe, no máximo, 36 XP de PvP por dia.
- O limite diário não pode ser contornado alternando comandos ou reiniciando o bot.

Perder uma batalha válida ainda pode render uma recompensa pequena de participação, para que experimentar o combate não seja sempre uma punição. A derrota não reduz XP, nível, vínculo ou cuidados.

### Regras gerais contra repetição

- Uma ação só recompensa quando o evento de domínio correspondente foi concluído.
- Repetir uma mensagem, callback ou comando não cria outro evento.
- Atividades repetidas têm limites por criatura, jogador, grupo e período, conforme o tipo de recompensa.
- Recompensas não são dadas por ações canceladas, inválidas ou ainda pendentes.
- Bónus de primeira descoberta só pode ocorrer uma vez no escopo definido.
- Não recompensar spam, mensagens de baixo esforço ou ações que o próprio jogador possa reiniciar imediatamente sem custo.

## 9. Economia e recursos

### 9.1 Moeda

A primeira versão não terá uma moeda exclusiva para Tico Creatures. A Prata já existente permanece a moeda comum do Tico, isolada por jogador e grupo.

O RPG poderá usar Prata em itens opcionais, materiais comuns, personalização e serviços de conveniência. Não poderá vender diretamente:

- XP de criatura ou XP de Explorador;
- patentes e desbloqueios;
- pontos de desenvolvimento;
- vitórias, classificação competitiva ou transformações exclusivas;
- probabilidades de captura que ultrapassem os limites de equilíbrio.

### 9.2 Recompensas não monetárias

A preferência é oferecer recompensas que acrescentem escolhas ou personalização sem aumentar diretamente o poder:

- materiais de pesquisa;
- itens cosméticos;
- páginas e selos de diário;
- itens de cuidado ou conveniência com efeito transparente;
- acesso a desafios e encontros de história.

Itens consumíveis devem ter ID estável, descrição, efeito, origem e registo de entrada/saída. Um item não pode ser duplicado por reenvio de mensagem.

### 9.3 Orçamento económico

A Prata concedida pelo Tico Creatures deve ser contabilizada junto das fontes já existentes. Antes de ativar qualquer pagamento monetário, a Etapa 7 deverá mapear os fluxos de entrada e saída da economia, os preços relevantes e o saldo médio.

Não criar uma segunda carteira, saldo paralelo ou moeda que possa ser convertida informalmente em Prata.

## 10. Rankings

Os rankings devem mostrar mérito em dimensões diferentes, sem misturar riqueza com progresso de jogo.

| Ranking | Critério | Escopo proposto |
|---|---|---|
| Exploradores | XP de Explorador | Grupo |
| Pesquisa | espécies e habitats descobertos | Grupo |
| Colecionadores | indivíduos registados e marcos de coleção | Grupo |
| Competitivo | classificação de PvP, se aprovada após simulação | Grupo |

O ranking de Prata existente continua separado.

### Regras de justiça

- rankings não podem usar a raridade isolada como medida de mérito;
- dados devem pertencer ao mesmo contexto de grupo;
- empates devem ter um critério estável e transparente;
- ranking competitivo não deve ser baseado apenas em número bruto de batalhas;
- derrotas e partidas canceladas não devem ser usadas para manipular uma classificação;
- não permitir que uma conta ganhe posições por transferências ou compras de criaturas;
- o ranking competitivo fica desativado até existir uma fórmula de pontuação e proteção contra partidas combinadas.

A primeira versão pode apresentar rankings informativos sem prémios de poder. Prémios sazonais, se existirem, devem ser cosméticos.

## 11. Temporadas e eventos

Temporadas são ciclos opcionais de conteúdo, não um reinício da coleção.

Proposta inicial:

- duração de 4 a 6 semanas;
- um tema narrativo e objetivos específicos;
- desafios que reutilizam habitats e criaturas existentes;
- conquistas sazonais com histórico preservado;
- recompensas principalmente cosméticas;
- eventos especiais com calendário e condições explícitas.

Ao terminar uma temporada:

- criaturas, XP, níveis, patentes e conquistas permanentes não são apagados;
- itens cosméticos já recebidos permanecem;
- missões sazonais expiradas deixam de ser resgatáveis depois do prazo anunciado;
- conteúdo especial pode regressar em outra temporada;
- nenhuma espécie essencial à campanha deve ficar permanentemente inacessível por ter perdido um evento.

A ausência numa temporada não causa perda de progresso permanente.

## 12. Idempotência, persistência e integridade

Cada recompensa precisa de uma origem que possa ser identificada e validada.

### Identificadores conceituais

- `rewardId`: identidade única da concessão.
- `sourceType`: missão, treino, expedição, batalha, conquista ou evento.
- `sourceId`: ID da atividade de origem.
- `ownerKey` e `groupId`: contexto do beneficiário.
- `creatureId`: indivíduo beneficiado, quando aplicável.
- `periodKey`: dia, semana ou temporada, quando houver limite temporal.
- `amount` e `rewardType`: quantidade e natureza da recompensa.
- `createdAt`: data da concessão.

Esses campos são contratos conceituais, não um esquema Mongoose definitivo.

### Invariantes

1. Uma mesma origem não pode pagar duas vezes a mesma recompensa.
2. A conclusão e o resgate de uma missão devem ter estados distintos.
3. Um resgate precisa validar proprietário, grupo, período e objetivo.
4. XP, item e estado de resgate devem ser persistidos sem conceder duplicatas.
5. Uma falha parcial não pode deixar o objetivo marcado como pago sem a recompensa, nem pagar a recompensa sem o registo correspondente.
6. Limites diários devem ser verificados no servidor, não apenas no texto exibido.
7. A lógica deve funcionar com múltiplas instâncias do bot; memória local não é fonte de verdade.
8. A implementação deverá usar índices únicos e atualizações condicionais. Transações MongoDB podem reforçar a operação quando disponíveis, mas não devem ser a única proteção.

## 13. Comandos e apresentação conceitual

Os nomes são rascunhos e não autorizam registar comandos nesta etapa.

| Comando candidato | Função |
|---|---|
| `!explorador` | Ver patente, XP e próximo marco |
| `!progresso` | Ver resumo de progresso do RPG |
| `!missoescriatura` | Consultar objetivos diários, semanais e narrativos |
| `!conquistas` | Consultar conquistas desbloqueadas e pendentes |
| `!habitats` | Ver regiões disponíveis e requisitos |
| `!diario` | Consultar descobertas e marcos |
| `!rankingcriaturas` | Consultar rankings do Tico Creatures |
| `!temporada` | Consultar evento ativo e respetivo prazo |

A apresentação deve separar visualmente XP do Explorador, XP da criatura e Prata. Toda recompensa deve indicar a origem e o limite aplicável.

## 14. Critérios de teste e balanceamento

Antes de qualquer implementação ou ativação, deverão ser simulados:

- a curva de XP dos níveis 1 a 100;
- a progressão de uma criatura com treino frequente e outra casual;
- a diferença entre recompensas por exploração, treino, missões e PvP;
- o limite diário de XP por fonte;
- as patentes e o tempo médio até cada desbloqueio;
- o acesso a todos os seis habitats regulares;
- a frequência de encontros especiais nas Ruínas do Eco;
- o impacto dos prémios sobre a entrada e saída de Prata;
- partidas repetidas entre as mesmas contas;
- resgates concorrentes de uma mesma missão;
- reinício do bot durante concessão de recompensa;
- evolução simultânea de várias criaturas sem duplicação de XP.

### Critérios mínimos de aprovação

- nenhuma espécie fica permanentemente inferior por ter menor raridade;
- nenhum atributo ultrapassa o limite apenas por acúmulo de nível;
- a patente do Explorador não é comprável nem obtida por spam;
- não há recompensa duplicada após repetição de comando ou reinício;
- uma derrota não apaga progresso;
- ausência não causa perda de criaturas, XP, níveis ou desbloqueios;
- a economia permanece compreensível e sem moeda paralela;
- as recompensas de PvP não tornam partidas combinadas a melhor fonte de evolução.

## 15. Decisões pendentes e próximos passos

### Propostas desta etapa

- três trilhos independentes: criatura, Explorador e Prata;
- níveis de criatura de 1 a 100 com curva explícita de XP;
- 20 pontos de desenvolvimento distribuíveis até ao nível 100;
- seis patentes e desbloqueio gradual dos habitats;
- missões diárias, semanais e narrativas;
- conquistas permanentes;
- recompensas limitadas e idempotentes;
- rankings separados por mérito;
- temporadas sem reinício da coleção;
- ausência de uma nova moeda na primeira versão.

### Ainda exige validação

- fórmula de XP e ritmo de evolução após simulações;
- valores por atividade e limites diários;
- patamares das patentes e requisitos das regiões;
- marcos de técnicas e compatibilidade com cada espécie;
- requisitos individuais de transformação;
- prémios e pontuação de rankings competitivos;
- duração e frequência das temporadas;
- eventual recompensa em Prata e orçamento da economia.

### Próxima etapa

A arquitectura da Etapa 7 já está documentada. Na implementação técnica, após o Lote E, o próximo passo é o Lote F — Companheiro, equipa e técnicas. XP do Explorador, missões e economia continuam pendentes e não devem ser confundidos com o XP individual da criatura.
