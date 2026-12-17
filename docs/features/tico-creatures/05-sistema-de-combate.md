# Tico Creatures — Etapa 5: Sistema de Combate

**Documento:** 05 — Sistema de Combate  
**Versão:** 0.1 (proposta de design e balanceamento preliminar)  
**Estado:** proposta 0.1 sujeita a simulação; subconjunto PvP implementado localmente no Lote G e testado na primeira integração MongoDB isolada da Fase 10; sem aprovação final do balanceamento  
**Dependências:** Etapas 1–4, em estado de proposta  
**Escopo:** formato de combate, equipas, turnos, ações, atributos, afinidades, técnicas, efeitos, vitória, persistência e integridade.  
**Ainda fora do escopo:** recompensas finais, ranqueamento competitivo, PvE completo, scheduler automático, migração e activação em produção.

---

## 1. Objetivo

Criar um combate por turnos em que a leitura do adversário, a afinidade, a escolha de técnicas, a proteção e a troca de criaturas tenham mais importância do que raridade isolada ou força bruta.

O combate do novo Tico Creatures será um sistema próprio. Não será uma reprodução de fórmulas, nomes, interface ou progressão específica de outra franquia.

Princípio central:

> O resultado deve nascer das decisões dos jogadores e das características dos indivíduos. Nenhuma criatura deve vencer automaticamente por ser Singular, ter nível superior ou possuir um único atributo extremo.

---

## 2. Situação atual e separação do legado

A implementação atual foi consultada em pets.js e petRpg.js. O Tico Pets já tem:

- uma competição chamada duelo;
- uma competição chamada corrida;
- cálculo de pontuação com ataque, defesa, velocidade, energia, saúde, nível e variação aleatória;
- histórico de vitórias, derrotas e empates;
- custo de energia e recompensa de XP;
- cooldown por participante.

Essas modalidades são resolvidas por pontuação. Elas não possuem seleção de movimentos, turnos, efeitos persistentes, equipa ou estado de combate.

### Regra de compatibilidade

- Os comandos e o comportamento de competição do Acervo Clássico devem continuar funcionando durante a transição.
- O novo combate será exclusivo dos indivíduos de Tico Creatures.
- Não converter os três atributos antigos attack, defense e speed em quatro atributos de combate automaticamente.
- Não reinterpretar o campo antigo health como Vigor.
- O novo sistema terá sessões, técnicas, atributos e histórico próprios.
- Qualquer substituição ou migração de comandos só será considerada nas etapas 7 e 8.

---

## 3. Formato de batalha proposto

### 3.1 Combate jogador contra jogador

A primeira versão será PvP dentro do mesmo grupo, com convite e aceitação explícitos. O desafiante não poderá iniciar uma luta sem o adversário aceitar.

O formato suporta equipas de **um a três indivíduos por jogador**:

- as duas equipas devem ter o mesmo número de criaturas;
- cada treinador escolhe de um a três indivíduos da própria coleção;
- só uma criatura fica ativa no campo de cada vez;
- os restantes membros ficam como reservas;
- uma criatura derrotada não pode regressar à mesma batalha;
- a batalha termina quando todos os indivíduos de uma equipa forem derrotados ou alguém desistir.

Permitir 1v1, 2v2 ou 3v3 torna o formato acessível a quem acabou de capturar a primeira criatura e continua compatível com a equipa de três lugares definida na Etapa 4.

### 3.2 Primeiro lançamento

O primeiro lançamento deverá concentrar-se em duelos PvP. Batalhas contra criaturas selvagens, chefes, torneios, raids e batalhas cooperativas ficam para expansões futuras.

A captura continua a ser resolvida pelo sistema de sintonia da Etapa 3. O combate não será uma condição obrigatória para capturar uma criatura.

---

## 4. Preparação da batalha

1. O jogador envia um desafio e identifica o adversário no grupo.
2. O adversário recebe o formato proposto e aceita ou recusa.
3. Depois da aceitação, ambos escolhem equipas do mesmo tamanho.
4. O sistema valida a propriedade, o estado e a disponibilidade de cada indivíduo.
5. Cada equipa escolhe uma criatura inicial.
6. A sessão é persistida e o primeiro turno começa.

Regras:

- não aceitar uma equipa com IDs duplicados;
- não aceitar indivíduos de outro proprietário ou grupo;
- não aceitar criaturas em abrigo, arquivadas ou libertadas;
- uma mesma criatura não pode participar em duas batalhas simultâneas;
- a confirmação deve reservar os indivíduos para a sessão;
- convites expirados não bloqueiam indivíduos;
- uma recusa não altera coleção, experiência ou cuidados.

---

## 5. Os quatro atributos de combate

A Etapa 2 propôs um orçamento de 200 pontos por espécie. A Etapa 5 define como cada atributo participa na batalha.

| Atributo | Uso |
|---|---|
| Vigor | determina o Vigor máximo e atual durante a batalha |
| Ataque | influencia o dano de técnicas ofensivas |
| Defesa | reduz dano recebido |
| Agilidade | influencia ordem e prioridade de ações |

O Vigor de combate é uma reserva temporária da sessão. A saúde e as necessidades do indivíduo continuam a ser dados de cuidado fora da batalha.

### 5.1 Vigor

- O Vigor máximo inicial deriva do atributo Vigor efetivo do indivíduo.
- No começo de cada batalha, o Vigor atual é igual ao máximo.
- Quando chega a zero, a criatura é derrotada naquela sessão.
- O Vigor volta ao máximo quando a batalha termina.
- Não é convertido em perda de saúde, fome ou higiene.

### 5.2 Atributos efetivos

O combate usa atributos efetivos calculados a partir de:

- atributos-base da espécie;
- nível do indivíduo;
- pontos de treino;
- forma atual;
- efeitos temporários da batalha.

Esta função deverá ser única, determinística e reutilizada por ficha, interface e motor de combate. O motor não deve somar bónus sucessivamente ao estado já calculado, pois isso causaria crescimento cumulativo involuntário.

A fórmula final de crescimento por nível e treino será fechada na Etapa 6, depois de simulações com todas as espécies.

---

## 6. Afinidades e interações

A primeira versão utiliza uma relação circular de seis afinidades. Uma afinidade tem uma vantagem clara, uma resistência clara e quatro interações neutras.

| Afinidade atacante | Tem vantagem sobre | Tem desvantagem contra |
|---|---|---|
| Chama | Flora | Sombra |
| Flora | Rocha | Chama |
| Rocha | Pulso | Flora |
| Pulso | Maré | Rocha |
| Maré | Sombra | Pulso |
| Sombra | Chama | Maré |

### Multiplicadores preliminares

| Relação | Multiplicador |
|---|---:|
| Vantagem | 1,25× |
| Neutra | 1,00× |
| Resistência | 0,80× |

A relação não deve criar imunidade. Um ataque com desvantagem continua a causar dano.

### Explicação temática do ciclo

- Chama supera Flora por calor e combustão.
- Flora supera Rocha ao penetrar, envolver e fragmentar matéria.
- Rocha supera Pulso ao absorver e aterrar vibrações e descargas.
- Pulso supera Maré ao perturbar fluxos e condução.
- Maré supera Sombra ao revelar contornos e dissipar disfarces.
- Sombra supera Chama ao ocultar, abafar e limitar a propagação da luz.

Estas justificações são regras ficcionais do universo, não afirmações científicas.

### Regras de simplicidade

- As 12 espécies iniciais têm uma afinidade primária cada.
- A afinidade é determinada pela espécie, não sorteada por indivíduo.
- Afinidades duplas ficam fora do primeiro lançamento.
- A raridade não altera o multiplicador de afinidade.
- Não utilizar vantagem acumulada superior a 1,25× no primeiro lançamento.

---

## 7. Técnicas e espaços de habilidade

Cada indivíduo terá até quatro espaços de técnica equipados.

### Composição inicial proposta

1. **Técnica básica:** ação ofensiva simples, sem cooldown.
2. **Técnica-assinatura:** ligada à espécie e à sua identidade.
3. **Técnica aprendida:** desbloqueada por crescimento ou treino.
4. **Técnica escolhida:** espaço flexível para personalização.

Uma criatura de nível inicial pode começar com duas técnicas disponíveis e desbloquear os espaços restantes. O número de técnicas equipadas nunca deve exceder quatro na primeira versão.

### Dados de uma técnica

| Campo | Função |
|---|---|
| moveId | identificador estável |
| nome | nome apresentado |
| afinidade | afinidade da técnica |
| categoria | ofensiva, defesa, controlo ou suporte |
| poder | intensidade base |
| prioridade | ordem relativa dentro do turno |
| cooldown | turnos de espera |
| efeito | efeito adicional limitado |
| descrição | explicação clara do resultado |

A técnica não deve depender do texto do nome para executar efeitos. O motor usa moveId e dados validados.

### Categorias

- **Ofensiva:** causa dano.
- **Defesa:** reduz ou prepara a resposta a dano.
- **Controlo:** altera temporariamente atributos ou condições.
- **Suporte:** recupera ou melhora uma condição durante a batalha.

Não haverá efeitos permanentes de combate no primeiro lançamento.

---

## 8. Ações por turno

Cada jogador escolhe uma ação por turno, sem ver antecipadamente a escolha do oponente.

A interface poderá utilizar lista interativa, mas os comandos de texto devem continuar disponíveis.

| Ação | Resultado |
|---|---|
| Técnica | executa uma técnica equipada e disponível |
| Guardar | reduz o próximo dano recebido |
| Trocar | coloca uma criatura de reserva em campo |
| Desistir | encerra a batalha com vitória do adversário |

### Guardar

A ação Guardar reduz em **35%** o próximo dano recebido até ao começo do turno seguinte. O efeito não acumula com outra guarda.

### Trocar

Trocar consome a ação do jogador. A nova criatura entra antes de técnicas de prioridade normal; ataques adversários já escolhidos podem atingir a nova criatura.

Se a criatura ativa for derrotada, a troca deixa de ser opcional: o treinador deve selecionar uma reserva válida ou o sistema escolhe a primeira reserva disponível após o limite de tempo.

### Técnicas indisponíveis

Uma técnica em cooldown não pode ser selecionada. A interface deve mostrar quantos turnos faltam e impedir o envio de uma ação inválida.

---

## 9. Ordem de resolução

As escolhas ficam ocultas até os dois jogadores terem confirmado a ação ou o prazo terminar.

A ordem de resolução será:

1. validar as duas ações;
2. resolver prioridade da ação;
3. em caso de prioridade igual, comparar Agilidade;
4. em empate de Agilidade, alternar quem resolve primeiro por turno;
5. resolver danos, efeitos, derrotas e substituições;
6. aplicar cooldowns e duração de efeitos;
7. gravar o resultado do turno;
8. apresentar o resumo e abrir o turno seguinte.

A Agilidade não deve decidir tudo sozinha. Prioridade, troca e guarda criam escolhas táticas que podem superar uma criatura mais rápida.

---

## 10. Fórmula preliminar de dano

A fórmula proposta para a primeira simulação é:

**Dano = arredondar(P × (0,55 + A/100) × (75/(75 + D)) × E × R × G)**

Onde:

- P = poder da técnica;
- A = Ataque efetivo de quem ataca;
- D = Defesa efetiva de quem recebe;
- E = multiplicador da afinidade;
- R = variação pequena e controlada entre 0,95 e 1,05;
- G = multiplicador de guarda: 0,65 se a proteção estiver ativa; 1,00 caso contrário.

O dano mínimo é 1. O dano não pode exceder o Vigor atual do alvo.

### Poderes de referência

| Técnica | Poder preliminar |
|---|---:|
| Técnica básica | 20 |
| Técnica-assinatura | 24–30 |
| Técnica ofensiva aprendida | 18–28 |
| Técnica de controlo/suporte | definida pelo efeito; dano pode ser zero |

Os valores são pontos de partida, não números finais. A variação R deve ser gerada de forma reproduzível a partir da semente da sessão e do número do turno. O resultado calculado deve ser persistido antes de anunciar o turno.

Não incluir golpes críticos aleatórios no primeiro lançamento. Afinidade, prioridade, guarda e escolha de técnica já oferecem variedade suficiente para começar.

---

## 11. Efeitos temporários

A primeira versão deverá limitar os efeitos para evitar bloqueios prolongados e combinações difíceis de compreender.

### Efeitos candidatos

| Efeito | Consequência | Duração inicial |
|---|---|---:|
| Queimadura | perde 3% do Vigor máximo no fim do turno | 2 turnos |
| Lentidão | Agilidade efetiva reduzida em 20% | 2 turnos |
| Exposição | próximo dano recebido aumenta 15% | 1 acerto |

### Limites de segurança

- O mesmo efeito não acumula duração ou intensidade.
- Cada indivíduo pode ter no máximo um efeito negativo persistente de cada categoria.
- A duração é apresentada antes e depois de cada turno.
- Efeitos não persistem fora da batalha.
- Uma técnica de controlo não deve impedir o adversário de agir durante vários turnos seguidos.
- Efeitos não podem reduzir Agilidade abaixo de 50% do valor efetivo inicial.
- Cura ou remoção de efeitos deverá ser explícita e limitada.

O catálogo de movimentos da primeira versão deve utilizar poucos efeitos, com descrições diretas.

---

## 12. Duração, prazos e inatividade

O combate ocorre por mensagens, não por uma interface em tempo real. O sistema deverá evitar sessões abandonadas.

Proposta:

- 60 segundos para cada jogador escolher uma ação.
- Uma ausência de resposta faz o jogador perder a ação daquele turno.
- Duas ausências consecutivas do mesmo jogador resultam em desistência automática.
- Se ambos ficarem inativos simultaneamente, a sessão é encerrada sem vencedor.
- A sessão pode ser consultada a qualquer momento.
- O jogador pode desistir explicitamente.
- Um reinício do bot não apaga uma batalha ativa: a sessão é recuperada do estado persistente e os prazos são recalculados.

Os prazos são valores iniciais para teste e podem ser ajustados após observação de participação em grupos.

---

## 13. Vitória, derrota e empate

A vitória ocorre quando:

- todas as criaturas da equipa adversária foram derrotadas;
- o adversário desiste;
- o adversário atinge o limite de inatividade;
- uma condição de encerramento válida é acionada pela sessão.

A derrota não remove uma criatura da coleção, não reduz permanentemente nível e não prejudica o estado de cuidados.

O empate ocorre apenas quando as condições de fim acontecem simultaneamente ou quando a sessão é encerrada por inatividade simultânea conforme a regra anterior.

Uma batalha cancelada por erro técnico antes de um resultado confirmado não deve atribuir vitória, derrota, XP ou cooldown competitivo.

---

## 14. Estado persistente da batalha

A sessão deve guardar informação suficiente para recuperar sem duplicar ações ou recompensas.

Estados propostos:

| Estado | Significado |
|---|---|
| INVITED | convite enviado, aguardando resposta |
| TEAM_SELECTION | adversário aceitou; equipas em preparação |
| ACTIVE | batalha pronta para começar |
| WAITING_ACTIONS | aguardando ações do turno |
| RESOLVING | as ações foram bloqueadas e estão a ser resolvidas |
| FINISHED | resultado final confirmado |
| CANCELLED | sessão cancelada por regra ou erro recuperável |
| EXPIRED | convite expirou sem começar |

### Dados mínimos da sessão

- battleId imutável;
- groupId;
- participantes e identidades canónicas;
- creatureIds das duas equipas;
- criatura ativa de cada lado;
- Vigor atual de cada indivíduo naquela batalha;
- técnicas equipadas e cooldowns temporários;
- efeitos e duração;
- número do turno;
- ações submetidas;
- prazos;
- semente de aleatoriedade;
- resultado e motivo de encerramento;
- histórico estruturado de eventos.

O histórico deve guardar ações e resultados do jogo, não cópias completas de mensagens privadas ou dados pessoais desnecessários.

---

## 15. Idempotência e concorrência

O motor deverá garantir:

1. uma única aceitação por convite;
2. uma única equipa confirmada por participante;
3. uma ação por participante em cada turno;
4. uma única resolução por battleId e número de turno;
5. um único resultado final;
6. uma única concessão de XP e atualização de registos;
7. nenhum indivíduo em duas batalhas simultâneas;
8. nenhum ataque aplicado duas vezes por repetição de mensagem;
9. nenhuma recompensa em sessões CANCELLED ou EXPIRED.

As ações devem ter actionId e o turno deve ter uma chave única. A resolução precisa bloquear ou reivindicar atomicamente o turno antes de calcular e persistir o resultado.

Não presumir que transações MongoDB estão sempre disponíveis. O desenho técnico deverá considerar índices únicos, operações condicionais e recuperação idempotente.

---

## 16. Recompensas e registos

A Etapa 6 definirá os números finais de XP, moedas, conquistas e ranking. A Etapa 5 apenas estabelece a política:

- vencer pode conceder mais XP que perder;
- participar numa batalha válida também pode conceder progresso;
- desistir não deve premiar uma vitória completa do mesmo modo que lutar até ao fim;
- batalhas repetidas entre as mesmas contas não devem ser exploradas para farm;
- batalhas canceladas por erro técnico não concedem recompensa;
- a raridade não multiplica automaticamente XP ou força de combate.

Cada participante mantém registo de vitórias, derrotas e empates. A sessão mantém o relatório da batalha, incluindo equipa, turnos e resultado.

---

## 17. Exemplo de um turno

Suponha:

- Jogador A está com Cendril ativo.
- Jogador B está com Lutrim ativo.
- Cendril escolhe Brasa Guardada.
- Lutrim escolhe Guardar.

Ambas as escolhas ficam ocultas até serem submetidas. A resolução compara prioridade e Agilidade, aplica a técnica, considera o multiplicador de Chama contra Maré (neutro na matriz proposta), aplica a redução de dano da Guarda e grava o Vigor atualizado.

O resumo informa o dano, Vigor restante, cooldown e o próximo turno. Nenhuma saúde ou necessidade fora da batalha é alterada.

---

## 18. Auditoria preliminar dos 12 perfis

Para testar a fórmula, foi considerada uma técnica básica de poder 20 e um fator aleatório neutro de 1,00, sem vantagem elemental nem guarda. A fórmula produz aproximadamente:

| Espécie | Vigor-base | Dano básico aproximado |
|---|---:|---:|
| Cendril | 50 | 16 |
| Fulgorim | 40 | 16 |
| Lutrim | 55 | 12 |
| Nacoral | 65 | 10 |
| Brotillo | 55 | 12 |
| Musgato | 50 | 12 |
| Zuneco | 40 | 14 |
| Raiapisco | 45 | 15 |
| Nimbreu | 50 | 14 |
| Umbravox | 45 | 16 |
| Pedrux | 70 | 10 |
| Geodino | 60 | 11 |

Esta tabela é uma conferência aritmética com atributos-base da Etapa 2. Não é uma simulação de batalha completa e não prova equilíbrio.

### Leituras iniciais

- Cendril, Fulgorim e Umbravox causam mais dano neutro, mas têm Vigor ou Defesa inferiores.
- Nacoral e Pedrux são perfis de resistência e causam menos dano neutro.
- Zuneco ganha importância pela Agilidade, embora tenha Vigor baixo.
- A afinidade pode alterar os resultados em até 25% no modelo inicial.
- A fórmula deve ser testada em batalhas completas, com guarda, troca, técnicas especiais e efeitos.

Os testes de equilíbrio devem incluir todas as combinações de espécies e perfis de treino, não apenas comparar dano isolado.

---

## 19. Interface e comandos futuros

Nomes preliminares; ainda não registados no roteador:

| Intenção | Comando proposto |
|---|---|
| Desafiar | !desafiocriatura @pessoa |
| Aceitar | !aceitarbatalha |
| Recusar | !recusarbatalha |
| Consultar estado | !batalha |
| Escolher técnica | !tecnica <número> |
| Guardar | !guardar |
| Trocar | !trocarcriatura <número> |
| Desistir | !desistirbatalha |
| Consultar histórico | !historicojogos |

A interface deve mostrar apenas opções válidas para o turno, indicar cooldowns, deixar claro o tempo restante e confirmar quando uma ação foi registada.

As ações do adversário permanecem ocultas até ambos terem submetido ou o prazo terminar.

---

## 20. O que não entra no primeiro lançamento

Para controlar complexidade e facilitar balanceamento, ficam adiados:

- itens consumíveis dentro da batalha;
- batalhas contra chefes e criaturas selvagens;
- batalhas de equipa superiores a 3 contra 3;
- afinidades duplas;
- golpes críticos;
- imunidades elementais;
- efeitos de controlo que impeçam vários turnos;
- ranking mundial;
- torneios automáticos;
- observadores e apostas;
- conversão dos personagens do Acervo Clássico para as espécies novas.

---

## 21. Critérios de conclusão da Etapa 5

A etapa será aprovada quando houver concordância sobre:

- formato PvP e tamanhos de equipa;
- preparação e aceitação de desafios;
- ações disponíveis por turno;
- ordem de resolução;
- função dos quatro atributos;
- matriz das seis afinidades;
- fórmula de dano e multiplicadores;
- espaços, cooldowns e efeitos das técnicas;
- prazos e inatividade;
- vitória, derrota e empate;
- persistência e idempotência;
- recompensas a definir na Etapa 6;
- preservação das competições antigas.

A aprovação deste documento não autoriza alterar petRpg.js, pets.js, modelos, rotas, inventários ou dados do banco. A implementação será especificada na Etapa 7 e protegida por testes e migração na Etapa 8.

---

## 22. Resumo executivo

Tico Creatures terá um combate tático por turnos, inicialmente PvP, com equipas de um a três indivíduos por jogador e um indivíduo ativo de cada vez. A resolução considera técnica, prioridade, Agilidade, Defesa, Vigor, afinidade e efeitos temporários.

As seis afinidades terão uma matriz circular com vantagem moderada, sem imunidades. A fórmula de dano foi definida como hipótese verificável e aplicada aritmeticamente aos 12 perfis iniciais. O estado da batalha, as ações e o resultado terão persistência e proteção contra duplicidade.

O combate antigo do Tico Pets será preservado até uma migração deliberada. A nova mecânica não afetará a saúde, fome, energia ou coleção do Acervo Clássico.

## Registo técnico de implementação — Lote G

O Lote G implementa localmente a primeira versão do PvP persistente, mantendo este documento como proposta de design. Os valores de poder, cooldown e efeitos são parâmetros de teste, não balanceamento aprovado.

### Sessão e persistência

- O modelo CreatureBattle guarda participantes, grupo, snapshots das equipas, criatura activa, acções, prazo, resultado, histórico, semente determinística e revisão.
- Um índice parcial único reserva cada participante a uma única batalha activa por grupo. Um segundo índice idempotente protege a criação repetida do mesmo convite.
- A equipa é lida da CreatureCollection e validada por proprietário e grupo. O snapshot conserva atributos, afinidade e técnicas equipadas no momento do início; a sessão não altera permanentemente a criatura.
- As duas equipas têm de conter o mesmo número de indivíduos, entre um e três.
- O convite expira em dois minutos. Cada turno tem prazo de 60 segundos. O prazo é processado quando há consulta ou nova acção; não existe scheduler de fundo neste lote.
- As acções ficam ocultas até os dois jogadores submeterem. A sessão reivindica o estado RESOLVING por comparação de estado/turno antes de gravar o resultado, permitindo recuperação sem aplicar a mesma ronda duas vezes.

### Motor e regras executadas

- O motor é puro e determinístico. A variação de dano deriva de SHA-256 da semente da batalha, turno, atacante e técnica.
- A matriz de afinidades usa os multiplicadores preliminares de 1,25×, 1,00× e 0,80×.
- Guarda reduz o dano recebido em 35%; troca tem prioridade sobre técnicas normais; criaturas a zero de Vigor ficam derrotadas e a reserva entra automaticamente.
- O catálogo de combate associa a técnica básica e as doze assinaturas a categorias ofensivas, defesa, controlo ou suporte.
- Os efeitos de queimadura, lentidão e exposição são temporários. O cooldown é registado no snapshot da batalha.
- Duas ausências consecutivas de um jogador dão vitória ao adversário; duas ausências simultâneas dos dois jogadores terminam em empate. A desistência encerra imediatamente a sessão.

### Comandos registados

- !desafiocriatura @pessoa
- !aceitarbatalha <código> e !recusarbatalha <código>
- !batalha ou !batalha <código>
- !tecnica <posição>, !guardar e !trocarcriatura <posição>
- !desistirbatalha e !historicojogos

O reconhecimento continua a aceitar os cinco prefixos existentes, mas mensagens, ajuda e exemplos apresentam sempre !. O desafio exige uma menção explícita do adversário.

### Limites desta entrega

A flag TICO_CREATURES_BATTLE_ENABLED permanece desligada por padrão e exige a allowlist TICO_CREATURES_BATTLE_GROUPS. O modelo, os índices de batalha e a persistência de uma ronda com CAS foram testados numa instância MongoDB standalone isolada na Fase 10; não houve ligação à base de produção, replica set, cron, piloto ou publicação. Não são concedidos XP, Prata, itens ou classificação pela batalha; as recompensas permanecem reservadas à Etapa 6. O duelo e a corrida do Tico Pets continuam inalterados.