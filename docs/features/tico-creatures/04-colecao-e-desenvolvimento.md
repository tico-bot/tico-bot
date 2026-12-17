# Tico Creatures — Etapa 4: Coleção e Desenvolvimento

**Documento:** 04 — Coleção e Desenvolvimento  
**Versão:** 0.1 (proposta de design e domínio)  
**Estado:** design 0.1 sujeito a validação; identidade, crescimento, treino, equipa, companheiro e gestão inicial de técnicas implementados localmente nos Lotes E–F  
**Dependências:** Etapas 1–3, em estado de proposta  
**Escopo:** identidade individual, propriedade, coleção, companheiro, equipa, crescimento, treino, vínculo, cuidados, transformações e preservação do legado.  
**Fora do escopo do documento de design:** aprovação final de fórmulas, migração real, balanceamento empírico e interface definitiva. O estado técnico está registado na Etapa 8.

---

## 1. Objetivo

Definir como uma espécie passa a ser um indivíduo pertencente a um jogador, como esse indivíduo é guardado e desenvolvido e como se relaciona com a coleção e a equipa do seu explorador.

A regra fundamental:

> Uma espécie é uma definição do mundo. Uma criatura capturada é um indivíduo persistente. Coleção, companheiro e equipa são relações desse indivíduo com o jogador, não cópias da criatura.

O sistema novo deve permitir que dois jogadores tenham indivíduos da mesma espécie, mas com nomes, vínculos, experiências, trajetórias e histórias diferentes.

---

## 2. Diagnóstico do Tico Pets atual

A leitura do código confirmou:

| Recurso atual | Comportamento observado |
|---|---|
| Proprietário | Carteira identificada por jogador e grupo |
| Identidade individual | Campo petId em parte dos registros |
| Coleção | Array pets na CarteiraGrupo |
| Personagem ativo | Campo pet na mesma carteira, duplicando o registro ativo da coleção |
| Seleção | Jogador ativa um indivíduo da sua coleção do grupo |
| Renomeação | Altera o campo name do personagem ativo |
| Crescimento | XP, nível e atributos attack, defense e speed |
| Nível máximo | 100 no sistema legado |
| Desbloqueios | Habilidades por patamares de nível |
| Treino imediato | Treinar, brincar e passear concedem XP |
| Treino temporizado | petTraining persiste treino e recompensa na carteira do grupo |
| Cuidados | felicidade, energia, fome, saúde e higiene |
| Abrigo | Um personagem pode ficar guardado por até 20 minutos |
| Histórico de batalha | vitórias, derrotas e empates |

Há ainda uma compatibilidade histórica entre carteiras de grupo e registros globais antigos na coleção de utilizadores. O comando de abrigo possui um fluxo específico para trazer um abrigo global legado para um grupo, preservando o prazo original.

### Problema arquitetural a evitar

O modelo atual duplica o personagem ativo: uma cópia em pet e outra no array pets. O código possui funções para manter as duas representações sincronizadas, mas essa duplicação exige cuidados adicionais em cada alteração.

No novo domínio, cada indivíduo deverá ter uma única fonte de verdade. A coleção, o companheiro e a equipa guardarão referências ao identificador desse indivíduo.

---

## 3. Identidade e propriedade

A identidade individual deverá sobreviver a renomeações, mudanças de equipa, transformações e atualizações técnicas.

### 3.1 Identificador

Cada indivíduo terá um ID imutável e único, independente do nome, espécie ou apelido. Uma proposta de formato é UUID.

O ID não poderá ser reutilizado. Alterar o nome exibido não altera o identificador.

### 3.2 Proprietário e contexto

O sistema atual é isolado por jogador e grupo. A primeira versão de Tico Creatures deve preservar esta regra para evitar transferir silenciosamente uma criatura de uma coleção de grupo para outra.

A proposta de propriedade contém:

- identidade canónica do jogador, resolvida pela camada de identidade do Tico;
- ID do grupo ao qual aquela coleção pertence;
- ID individual da criatura;
- origem da captura ou obtenção.

A identificação do proprietário não deve depender de comparar diretamente apenas o texto bruto do JID, pois o projeto já possui resolução de identidades alternativas.

**Decisão proposta:** uma criatura pertence ao jogador dentro do contexto de um grupo. Uma futura coleção global entre grupos exigirá uma decisão de produto e uma migração explícita; não será presumida.

### 3.3 Espécie versus indivíduo

O indivíduo aponta para um speciesId do catálogo global. O nome original da espécie pertence ao catálogo. O apelido pertence ao indivíduo.

O apelido nunca deve substituir o nome científico ou de catálogo da espécie.

---

## 4. Estrutura conceitual de um indivíduo

Abaixo está a divisão lógica recomendada. Não é um esquema Mongoose definitivo.

| Bloco | Campos conceituais |
|---|---|
| Identidade | creatureId, speciesId, ownerKey, groupId |
| Apresentação | nickname, nicknameChangedAt |
| Origem | capturedAt, encounterId, habitatId, acquisitionMethod |
| Crescimento | level, xp, trainingProgress |
| Aptidões | trainingFocus, allocatedTrainingPoints |
| Vínculo | bond, bondHistory |
| Personalidade | temperamentId, temperamentHistory |
| Forma | currentFormId, evolutionHistory |
| Habilidades | learnedAbilityIds, equippedAbilityIds |
| Cuidados | health, energy, fullness, hygiene, happiness |
| Histórico | milestones, battleRecord, activityHistory |
| Integridade | schemaVersion, createdAt, updatedAt |

Nem todos os campos precisam ser gravados como cópias do mesmo dado. A forma atual e a espécie devem ser resolvidas usando IDs estáveis do catálogo.

### Regra de fonte única

- O catálogo guarda dados imutáveis ou versionados da espécie.
- O registro individual guarda o estado e a trajetória da criatura.
- A coleção guarda os IDs dos indivíduos pertencentes ao jogador.
- A equipa guarda os IDs dos indivíduos escalados.
- O companheiro selecionado é uma referência a um indivíduo da coleção e, por padrão, deve fazer parte da equipa.

A estrutura final dos documentos e coleções MongoDB ficará para a Etapa 7.

---

## 5. Coleção

A coleção é o arquivo completo das criaturas de um jogador naquele grupo. Não é a equipa de batalha e não é o catálogo global.

### Regras propostas

1. Uma captura bem-sucedida cria um indivíduo e uma única entrada na coleção.
2. Capturar outra criatura da mesma espécie cria outro indivíduo, com outro ID.
3. Uma falha ao gravar a coleção não pode deixar uma criatura capturada sem proprietário nem conceder duas cópias.
4. A coleção não deve depender do apelido, pois o apelido é mutável.
5. A ordenação pode ser feita por data de captura, espécie, nível, raridade, forma ou apelido.
6. A coleção não terá um limite artificial inicial antes de conhecermos a escala e os custos reais de armazenamento.
7. Qualquer limite futuro deverá ter avisos claros e opções de expansão ou libertação voluntária, nunca remoção automática silenciosa.

### Estados de uma criatura

| Estado | Significado |
|---|---|
| STORED | Pertence à coleção e não está em atividade |
| COMPANION | Está selecionada como companheira |
| TEAM | Está escalada na equipa |
| SHELTERED | Está temporariamente no abrigo |
| RELEASED | Foi libertada deliberadamente, com confirmação |
| ARCHIVED | Está preservada num estado histórico ou legado |

Uma criatura não poderá estar em estados mutuamente exclusivos ao mesmo tempo. A implementação deverá representar as relações de forma explícita, em vez de gravar estados contraditórios.

**RELEASED** e **ARCHIVED** não autorizam apagar o histórico. Uma libertação deverá guardar data, origem, confirmação e identidade do indivíduo.

---

## 6. Companheiro e equipa

O Tico Pets atual possui apenas um personagem ativo por jogador e grupo. Tico Creatures terá uma distinção mais clara entre companheiro e equipa.

### Proposta inicial

- Cada jogador pode designar **um Companheiro** principal.
- A equipa de exploração e combate terá até **três indivíduos** na primeira versão.
- O companheiro principal deverá ocupar um dos três lugares da equipa.
- Os outros lugares podem permanecer vazios.
- Um indivíduo não poderá ocupar dois lugares da mesma equipa.
- Uma criatura no abrigo não pode ser escalada.
- A troca de equipa não remove nem altera os indivíduos da coleção.

O limite de três é uma decisão de escopo recomendada para o primeiro lançamento: permite variedade tática sem tornar listas, batalhas e gestão excessivamente longas no WhatsApp. O número deverá ser revisto na etapa de combate depois de simulações.

### Mudanças de equipa

A troca deve validar a propriedade e o estado do indivíduo, e depois atualizar a escalação de modo atómico. Uma mensagem repetida não pode duplicar o membro nem remover outra criatura.

A equipa é uma composição; não determina quem é o proprietário da criatura.

---

## 7. Apelido e personalidade

### Apelido

O apelido será opcional e independente do nome da espécie.

Regras propostas:

- entre 2 e 20 caracteres;
- remoção de espaços excedentes e caracteres de controlo;
- não permitir formatação que quebre cartões e comandos;
- apelidos duplicados são permitidos, pois o ID individual é a identidade real;
- a alteração do apelido não altera speciesId, creatureId ou histórico;
- o nome oficial da espécie permanece visível na ficha.

A antiga funcionalidade de renomeação será preservada conceitualmente, mas aplicada a qualquer indivíduo escolhido, não apenas ao companheiro atual.

### Temperamento

Cada indivíduo poderá ter um temperamento. A proposta inicial inclui cinco perfis:

| Temperamento | Tendência de comportamento |
|---|---|
| Sereno | observador e estável |
| Curioso | explora e interage frequentemente |
| Impetuoso | prefere desafios e treino ativo |
| Cauteloso | observa antes de agir |
| Afetuoso | desenvolve vínculos por interação |

O temperamento deverá enriquecer descrições, animações, interações e pequenas preferências de treino. Não dará um grande multiplicador de combate oculto.

A escolha entre temperamento gerado no encontro ou escolhido pelo jogador permanece aberta. Para a primeira versão, recomendo que o temperamento seja atribuído de forma visível ao criar o indivíduo, com possibilidade de influência por vínculo e experiências posteriores, sem rerrolagem paga.

---

## 8. Crescimento por experiência e nível

O crescimento é permanente e não deve depender da manutenção perfeita das necessidades diárias.

### Proposta de progressão inicial

- Nível inicial: 1.
- Nível máximo proposto: 100.
- XP ganho por atividades válidas, missões, exploração, treino e desafios.
- Curva de XP progressiva, com custos maiores nos níveis superiores.
- O ganho de XP deve ser comunicado e registado uma única vez.
- O indivíduo nunca perde nível ou XP por ficar ausente.
- Cuidados baixos não apagam experiência nem reduzem permanentemente os atributos.
- Repetições de comandos, mensagens ou callbacks não podem conceder XP mais de uma vez.

O nível 100 mantém uma referência familiar do Tico Pets atual. A fórmula exata de XP e os limites por atividade serão definidos depois das regras de combate e progressão.

### Marcos de crescimento

Os níveis podem desbloquear:

- novos espaços de habilidade;
- técnicas ou movimentos;
- opções de treino especializado;
- interações e desafios;
- requisitos de transformação.

Os patamares não serão iguais para todas as espécies. O catálogo definirá os marcos relevantes de cada linha evolutiva.

---

## 9. Treinamento e aptidões

O treino deve permitir ao jogador construir um estilo para a criatura, sem transformar XP num aumento automático e indiscriminado de todos os atributos.

### Focos iniciais

| Foco | Atributos privilegiados |
|---|---|
| Potência | Ataque |
| Guarda | Defesa e Vigor |
| Mobilidade | Agilidade |
| Equilíbrio | desenvolvimento distribuído |

A proposta é conceder pontos de treino em marcos definidos, com distribuição controlada pelo jogador dentro dos limites da espécie.

O jogador deverá conhecer o efeito antes de confirmar. O sistema não deve ultrapassar limites máximos, criar builds impossíveis ou permitir que uma única aptidão torne as outras irrelevantes.

A forma como os quatro atributos-base de 200 pontos se convertem em atributos individuais durante os níveis será especificada na etapa de combate. Os atributos não devem ser alterados repetidamente por arredondamentos cumulativos; deverão ser calculados de forma determinística a partir da espécie, nível, foco e pontos de treino.

### Treino temporizado

O treino que dura um período real pode continuar existindo. Na versão nova, deverá guardar creatureId e sessionId, não apenas o nome da criatura.

O resgate deverá ser idempotente: a mesma sessão concede XP uma única vez, mesmo se o usuário repetir o comando ou se o bot reiniciar entre a conclusão e o resgate.

**Registo técnico do Lote E:** existe uma sessão persistente por criatura, com duração inicial de 30 minutos e foco registado entre Potência, Guarda, Mobilidade e Equilíbrio. O resgate concede actualmente 35 XP por treino, com limite provisório de dois resgates por criatura e dia no fuso America/Sao_Paulo. O foco é descritivo e não aplica bónus ocultos. O XP é aplicado com recibo idempotente e um ledger recuperável. Estes valores estão implementados localmente para teste, mas continuam sujeitos a balanceamento e aprovação; não implicam activação de grupos.

---

## 10. Vínculo com o explorador

O vínculo mede a relação desenvolvida entre o indivíduo e o jogador.

Ele pode crescer por:

- atividades variadas em conjunto;
- exploração e descobertas;
- treino concluído;
- cuidados adequados;
- eventos ou marcos especiais.

O vínculo não deve subir indefinidamente por spam de um único comando. A contribuição de cada atividade pode ter limites ou retornos decrescentes.

### Regras propostas

- O vínculo não diminui apenas porque o jogador ficou ausente.
- Uma falha numa batalha não destrói o vínculo.
- O vínculo desbloqueia interações, confiança e alguns caminhos de transformação.
- O vínculo não pode ser comprado diretamente como vantagem de combate.
- O histórico de marcos importantes deve ser preservado.

Os valores, patamares e recompensas do vínculo serão definidos após as regras de progressão.

---

## 11. Cuidados e bem-estar

O atual Tico Pets utiliza felicidade, energia, fome, saúde e higiene. Esses conceitos podem permanecer, mas com regras menos punitivas.

O sistema deve distinguir:

- **Saúde/cuidados:** condição fora da batalha.
- **Vigor de combate:** reserva usada apenas nos combates.
- **Energia:** disposição para determinadas atividades.
- **Fome e higiene:** necessidades de manutenção.
- **Felicidade e vínculo:** qualidade da interação e relação.

### Salvaguardas

1. A ausência do jogador não pode matar ou eliminar uma criatura.
2. Necessidades baixas não podem causar perda permanente de nível ou evolução.
3. O sistema não deve exigir check-ins diários para proteger uma coleção.
4. Uma criatura debilitada deve poder recuperar-se com tempo, cuidados ou itens.
5. O custo de recuperação deve ser razoável e claramente informado.
6. A saúde de cuidados não será reutilizada como Vigor de combate.
7. O jogador deve conseguir consultar os efeitos de um item antes de consumi-lo.

---

## 12. Transformações e caminhos evolutivos

A transformação é uma mudança de forma ou capacidades definida pela espécie. Não é simplesmente mudar a etiqueta de estágio por alcançar determinado nível.

### Tipos de caminho possíveis

- **Linear:** uma forma seguinte claramente definida.
- **Alternativo:** o indivíduo pode escolher entre dois ou mais caminhos.
- **Condicional:** depende de vínculo, treino, habitat, horário, evento ou item.
- **Sem transformação:** a espécie mantém a sua forma e progride por habilidades e domínio.

Nem todas as espécies precisam transformar-se. Uma criatura sem transformação não será inferior por definição.

### Requisitos

Uma transformação poderá combinar:

- nível mínimo;
- vínculo mínimo;
- foco de treino;
- descoberta de habitat;
- item especial;
- realização de um marco;
- decisão consciente do jogador.

O catálogo de espécies deverá declarar quais são as formas e caminhos possíveis. A etapa 4 define as regras gerais; os detalhes de cada espécie serão preparados na próxima revisão do catálogo.

### Confirmação e histórico

Antes de transformar, o sistema apresentará:

1. forma atual;
2. forma resultante;
3. requisitos cumpridos e em falta;
4. alterações previstas;
5. habilidades adquiridas ou substituídas;
6. confirmação explícita do jogador.

Uma transformação confirmada gera um evento de histórico e atualiza a forma atual. Nunca cria uma nova criatura separada nem apaga a identidade individual.

A transformação poderá alterar atributos-base e aparência, mas não deve apagar XP, vínculo, apelido, origem, vitórias, conquistas ou histórico.

A reversibilidade e os caminhos alternativos devem ser definidos espécie a espécie; não será prometido um botão universal de desfazer.

---

## 13. Histórico e marcos individuais

Cada criatura terá um histórico resumido e consultável, incluindo:

- data e região da captura;
- método ou evento de obtenção;
- primeiros marcos de nível;
- foco e marcos de treino;
- evolução e transformações;
- conquistas e torneios;
- mudanças de apelido;
- períodos de abrigo e libertação, se aplicável.

O histórico não deve guardar cópias integrais de mensagens de chat nem informações pessoais desnecessárias. Deve registrar eventos do jogo com IDs, datas e dados mínimos.

---

## 14. Abrigo, armazenamento e libertação

O abrigo legado funciona com prazo curto de 20 minutos. Essa regra deverá continuar válida enquanto o Acervo Clássico utilizar o comando atual.

Para Tico Creatures, proponho distinguir:

- **Armazenamento:** situação normal de um indivíduo que pertence à coleção, mas não está na equipa.
- **Abrigo temporário:** proteção transitória com prazo, se a funcionalidade continuar necessária.
- **Libertação:** decisão explícita e confirmada que encerra a propriedade ativa.
- **Arquivo:** preservação administrativa ou histórica sem participação nas atividades.

A coleção já é o armazenamento permanente. Não devemos forçar o jogador a depositar cada indivíduo num abrigo temporário para o retirar da equipa.

### Libertação

A libertação não será implementada antes de haver confirmação em duas etapas e regras de recuperação. A primeira versão deve preferir arquivar ou retirar da equipa, em vez de apagar um indivíduo.

Se uma libertação definitiva vier a existir, deve explicar claramente o que deixa de estar disponível e preservar um comprovativo histórico da operação.

---

## 15. Compatibilidade com o Acervo Clássico

O Acervo Clássico contém 11 definições ativas no código e seis imagens adicionais ainda sem definição de personagem. Todos os dados e assets são preservados e não serão convertidos automaticamente em espécies novas. O inventário é mantido em 00-acervo-classico-e-assets.md.

### Campos e dados a preservar

- type e name originais;
- raridade legada;
- petId, quando existente;
- attack, defense e speed;
- level, xp e skills;
- ability, xpMult e pontMult;
- vitórias, derrotas e empates;
- acessórios;
- capturedAt e timestamps de interação;
- saúde e necessidades;
- dados de abrigo e treino ainda válidos.

### Regras de coexistência

1. O Acervo Clássico mantém os seus próprios tipos e imagens.
2. O catálogo Tico Creatures utiliza speciesId novo.
3. Um legacy type nunca será interpretado como speciesId.
4. Um personagem antigo não será associado a Cendril, Lutrim ou outra espécie por semelhança de atributos.
5. O indivíduo legado continua consultável enquanto houver registos válidos.
6. Os itens e os identificadores antigos continuam reconhecidos.
7. Um eventual modo de conversão exigirá escolha explícita, cópia de segurança, simulação e rollback.

### Identificadores sem petId

Alguns registos antigos podem não conter petId. A correção de identidade desses registos deverá ser feita numa migração própria, com comparação cuidadosa entre pet ativo e pets da coleção. Não se deve atribuir um ID novo a cada cópia duplicada do mesmo indivíduo.

### Abrigo global legado

O antigo abrigo associado ao modelo global de utilizador não deve ser apagado ou movido automaticamente. O mecanismo atual de migração de abrigo deverá ser mantido até uma migração formal demonstrar que os estados foram preservados.

---

## 16. Estratégia de migração futura

A migração deve ser aditiva e em fases.

### Fase A — Inventário e cópia de segurança

- contar carteiras, indivíduos, abrigos e treinos;
- identificar registros sem petId;
- identificar diferenças entre pet ativo e cópia na coleção;
- preservar todos os campos desconhecidos relevantes;
- criar cópia de segurança verificável antes de qualquer escrita.

### Fase B — Simulação sem escrita

- gerar um relatório de associação entre registros antigos e novos;
- identificar duplicados e conflitos;
- comparar contagens antes e depois;
- identificar casos que exigem resolução manual;
- estimar efeitos sobre inventários e referências de treino.

### Fase C — Migração aditiva

- criar os novos registros de legado ou a camada de leitura compatível;
- preservar todos os campos antigos;
- não substituir o sistema antigo como fonte de verdade antes da validação;
- garantir IDs únicos e referências consistentes.

### Fase D — Leitura paralela e reconciliação

- comparar resultados dos leitores antigo e novo;
- verificar coleções, companheiro, equipa e abrigo;
- testar renomeação e treinamento em ambiente isolado;
- reconciliar divergências antes de ativar escrita nova.

### Fase E — Ativação gradual

- habilitar um grupo de teste;
- monitorizar falhas, duplicidade e desempenho;
- ampliar progressivamente;
- manter opção de retorno ao leitor legado durante a janela de estabilização.

**Nenhuma destas fases faz parte da execução da Etapa 4.** A etapa define requisitos para a futura implementação e migração.

---

## 17. Integridade, concorrência e segurança

- Cada indivíduo tem uma única chave única de identidade.
- A coleção não pode conter a mesma referência duas vezes.
- A equipa não pode conter referências duplicadas nem criaturas de outro proprietário.
- Apenas o dono pode alterar apelido, treino, equipa ou transformação.
- XP e recompensas utilizam IDs de operação para evitar duplicidade.
- Transformação é uma operação atómica ou recuperável.
- Treino temporizado utiliza sessionId e creatureId.
- Libertação e transferência exigem confirmação e trilho de auditoria.
- Leituras e escritas devem respeitar a identidade canónica do jogador e o escopo do grupo.
- Nenhuma atualização pode sobrescrever silenciosamente campos desconhecidos do Acervo Clássico.

A solução técnica deverá considerar concorrência entre várias instâncias do bot e falhas entre gravações relacionadas. Não assumir que uma transação MongoDB está sempre disponível.

---

## 18. Decisões recomendadas para a primeira versão

| Tema | Recomendação inicial |
|---|---|
| Escopo de propriedade | jogador por grupo |
| ID individual | UUID imutável |
| Apelido | opcional, 2–20 caracteres |
| Companheiro | 1 |
| Equipa | até 3 indivíduos |
| Nível | 1–100, sujeito a balanceamento |
| Temperamento | perfil visível, sem grande bónus oculto de combate |
| Vínculo | progride por atividades diversas e não decai por ausência |
| Treino | foco escolhido pelo jogador e marcos de desenvolvimento |
| Transformação | específica por espécie, com prévia e confirmação |
| Coleção | sem limite artificial inicial |
| Libertação | fora da primeira versão; arquivamento preferido |
| Legado | preservado, sem conversão automática |

---

## 19. Critérios de conclusão da Etapa 4

A etapa será considerada aprovada quando houver concordância sobre:

- identidade e propriedade individual;
- distinção entre espécie, indivíduo, coleção, companheiro e equipa;
- limite inicial de equipa;
- identidade e apelido;
- personalidade e temperamento;
- crescimento por XP e nível;
- aptidões e treino;
- vínculo com o explorador;
- separação entre cuidados e vigor de combate;
- regras gerais de transformação;
- histórico e libertação;
- preservação do Acervo Clássico;
- estratégia futura de migração aditiva e reversível.

A aprovação deste documento não autoriza alterar modelos, carteiras, handlers, comandos ou dados. A implementação pertence às etapas 7 e 8, após as regras de combate e progressão estarem especificadas.

---

## 20. Resumo executivo

Tico Creatures terá indivíduos com identidade persistente e independente da espécie. A coleção guarda todos os indivíduos; um deles pode ser designado Companheiro; até três poderão formar a equipa inicial. O crescimento decorrerá por XP, nível, treino e vínculo, enquanto os cuidados permanecerão separados dos atributos de combate.

As transformações serão próprias de cada espécie, poderão ter condições ou caminhos alternativos e exigirão confirmação. O Acervo Clássico permanecerá preservado e não será convertido automaticamente. A futura migração será aditiva, simulada, gradual e reversível.

Esta etapa define como o jogador constrói uma história com cada criatura. A etapa seguinte deverá definir como essas criaturas se enfrentam e como atributos, afinidades e habilidades funcionam em combate.

## Registo de implementação — Lote F

A implementação local reutiliza CreatureCollection como documento único por explorador e grupo. A equipa referencia no máximo três creatureId; não replica os indivíduos. As operações de adicionar, remover e seleccionar companheiro usam a revisão da coleção para compare-and-set. O companheiro tem de pertencer à equipa e é removido automaticamente da posição principal quando sai da equipa.

O catálogo técnico inicial possui uma técnica básica partilhada e uma técnica-assinatura por espécie, derivada dos IDs já existentes no catálogo. Capturas novas começam com ambas aprendidas e equipadas. A consulta e a gestão por IDs só mostram técnicas aprendidas e compatíveis com a espécie. A capacidade equipada é de duas técnicas nos níveis iniciais, três a partir do nível 25 e quatro a partir do nível 40.

Este lote não inventa poder, prioridade, cooldown ou efeitos de combate. A aprendizagem de técnicas adicionais por patamar (incluindo a técnica proposta para o nível 10) aguarda a definição e aprovação de um catálogo de técnicas aprendíveis por espécie. Criaturas já existentes não recebem técnicas por migração automática; apenas novas capturas recebem o conjunto inicial.