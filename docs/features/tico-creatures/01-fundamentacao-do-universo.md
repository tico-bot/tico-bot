# Tico Creatures — Etapa 1: Fundamentação do universo

**Documento:** 01 — Fundamentação do universo  
**Versão:** 0.1 (proposta-base para validação)  
**Estado:** elaborado; cânone ainda sujeito à aprovação  
**Escopo:** identidade, premissa narrativa, conceitos fundamentais e regras gerais.  
**Fora do escopo desta etapa:** implementação, alterações de banco de dados, comandos, balanceamento numérico e migração.

---

## 1. Visão do projeto

**Tico Creatures** será um RPG social de exploração, descoberta, captura por sintonia, coleção, cuidado, treinamento, transformação e batalhas entre criaturas originais.

A referência a Pokémon é estrutural: encontrar criaturas, formar vínculos, desenvolver uma coleção e participar de combates. O Tico não deverá reproduzir nomes, personagens, regiões, designs, textos, progressão de ginásios ou regras específicas de outra franquia.

O jogo precisa ter identidade própria e funcionar como uma experiência duradoura dentro do Tico Bot, com espaço para receber espécies, habitats, eventos, histórias e modos de jogo sem exigir uma reformulação completa a cada expansão.

### Declaração de identidade

> Em Tico Creatures, exploradores descobrem criaturas extraordinárias que vivem em equilíbrio com o mundo. Em vez de simplesmente dominá-las, aprendem a compreender sua natureza, conquistar sua confiança e formar vínculos. Cada criatura é um indivíduo; cada jornada constrói uma história diferente.

---

## 2. Direção criativa proposta

Como as três decisões criativas iniciais ainda não foram confirmadas, esta versão adota uma direção de trabalho para permitir o avanço do planejamento:

| Decisão | Proposta-base | Estado |
|---|---|---|
| Universo | Original, com fantasia e elementos modernos | Provisório |
| Ambientação | Mundo próprio conectado discretamente ao cotidiano | Provisório |
| Estilo visual | Fantasia carismática com influência de anime | Provisório |
| Personagens atuais | Acervo clássico preservado, separado do novo catálogo | Provisório |

Estas escolhas orientam o documento, mas não autorizam alterações irreversíveis no jogo ou nos dados.

---

## 3. O mundo: Teralume

**Teralume** é o nome provisório do mundo principal de Tico Creatures.

É um mundo de regiões habitadas, cidades, comunidades e extensos ambientes naturais. Algumas regiões são familiares e acessíveis; outras são isoladas, instáveis ou pouco compreendidas. A exploração revela que o mundo é muito mais vasto e diverso do que os primeiros mapas indicam.

Teralume não é um planeta composto apenas por arenas de combate. É um ecossistema vivo: as criaturas têm habitats, hábitos, necessidades, relações entre espécies e comportamentos próprios.

O cotidiano moderno e o fantástico coexistem. A tecnologia permite estudar e registrar descobertas, mas não substitui a observação, o cuidado e o conhecimento do ambiente.

**Nota de nomenclatura:** Teralume é um nome de trabalho. A validação definitiva do nome, dos locais e dos termos próprios ocorrerá antes da consolidação do cânone.

---

## 4. A força central: Ressonância

A **Ressonância** é um fenômeno natural que conecta as criaturas ao ambiente e às condições do mundo.

Ela não é uma energia ilimitada nem uma explicação automática para qualquer acontecimento. É uma propriedade que pode manifestar-se de diferentes formas conforme a espécie, o habitat, o estado da criatura e as condições ao redor.

A Ressonância fundamenta, em termos narrativos:

- as afinidades das criaturas;
- certos encontros e manifestações em habitats;
- instrumentos de observação e sintonia;
- transformações raras;
- fenômenos ambientais e eventos especiais.

As regras quantitativas e os efeitos de jogo da Ressonância não serão definidos nesta etapa. Eles deverão ser especificados e testados nas etapas de catálogo, exploração e combate.

---

## 5. As criaturas e os quatro conceitos fundamentais

As criaturas são seres vivos e independentes, com comportamento, necessidades, características e história.

O sistema deverá distinguir claramente:

### 5.1 Espécie

É a definição permanente de uma criatura no catálogo: identidade, aparência de referência, afinidades possíveis, habitat, comportamento, atributos-base e caminhos de transformação.

Uma espécie não é o mesmo que um personagem individual.

### 5.2 Indivíduo

É cada criatura concreta encontrada ou obtida por um jogador. Possui identidade própria e pode desenvolver diferenças em relação a outros indivíduos da mesma espécie.

Um indivíduo poderá ter, conforme as regras futuras, identificador, apelido, atributos, experiência, estado de saúde, personalidade, vínculos e histórico.

### 5.3 Companheiro

É o indivíduo escolhido para acompanhar o explorador em determinada atividade. Ser companheiro é uma função do indivíduo, não uma espécie ou uma cópia separada dele.

### 5.4 Coleção

É o conjunto de indivíduos preservados pelo jogador no contexto de propriedade definido pelo sistema. A coleção não deverá ser confundida com a equipe ativa nem com o catálogo global de espécies.

---

## 6. O papel do jogador e da organização Tico

O jogador é um **Explorador**: alguém que descobre habitats, regista observações, encontra criaturas e desenvolve vínculos com elas.

A organização que dá suporte às expedições será chamada provisoriamente de **Rede de Exploração Tico**. Ela fornece estrutura para registos, solicitações, desafios e eventos, mas não será dona das criaturas nem a origem de todas as descobertas.

A Rede Tico é um enquadramento narrativo para missões e funcionalidades sociais. Ela não deve transformar o universo numa sequência obrigatória de tarefas.

Os jogadores poderão desenvolver estilos diferentes: colecionador, pesquisador, cuidador, treinador, explorador ou competidor. Nenhum estilo deverá ser obrigatório para participar do restante jogo.

---

## 7. Descoberta, captura e vínculo

O encontro deve ser uma parte importante da experiência. Uma criatura não deve aparecer apenas como uma linha aleatória de recompensa: o contexto do encontro pode considerar habitat, horário, clima, atividade, eventos e condições especiais.

A captura será tratada como **sintonia** ou formação de vínculo. O instrumento oferece segurança e facilita o primeiro contacto; não transforma a criatura numa propriedade sem vontade ou personalidade.

Princípios propostos:

1. O encontro e a tentativa de sintonia devem ser compreensíveis para o jogador.
2. A dificuldade deve depender de características justificáveis, não apenas de uma raridade arbitrária.
3. Uma falha não deve apagar, ferir ou destruir uma criatura.
4. A captura bem-sucedida cria um novo indivíduo na coleção, sem sobrescrever outro.
5. As regras devem evitar duplicações causadas por mensagens repetidas, concorrência ou múltiplas instâncias do bot.

As Esferas Íris, Aurora e Eclipse já existentes poderão servir como referência histórica para os novos instrumentos. Os seus nomes, funções e correspondência com itens antigos serão decididos na etapa de captura, sem renomear ou consumir inventários agora.

---

## 8. Afinidades: primeira proposta conceitual

As afinidades representam tendências naturais, não rótulos de personalidade nem garantias de vitória.

O primeiro conjunto de trabalho mantém as seis ideias exploradas no planejamento:

| Afinidade provisória | Identidade temática | Tendência possível |
|---|---|---|
| Chama | calor, impulso e transformação | pressão ofensiva |
| Maré | fluxo, adaptação e resistência | sustentação e resposta |
| Flora | crescimento, simbiose e renovação | recuperação e controle |
| Pulso | energia, vibração e movimento | velocidade e ritmo |
| Sombra | ocultação, mistério e percepção | efeitos e estratégia |
| Rocha | matéria, estabilidade e proteção | defesa e resistência |

Esta tabela não define ainda vantagens, fraquezas, multiplicadores ou habilidades. A matriz de interações só deverá ser criada na etapa 2, quando o catálogo inicial puder ser avaliado como um conjunto equilibrado.

Também permanece em aberto se uma espécie terá uma afinidade, duas afinidades ou variações por indivíduo. A decisão deve evitar complexidade desnecessária no primeiro lançamento.

---

## 9. Crescimento, transformação e raridade

**Crescimento** é o desenvolvimento gradual de um indivíduo: experiência, aprendizagem, atributos, vínculos e domínio de habilidades.

**Transformação** é uma mudança significativa na forma ou nas capacidades de uma criatura. Poderá ter requisitos diferentes por espécie, e algumas espécies poderão admitir caminhos alternativos.

**Raridade** indica principalmente a dificuldade ou a circunstância de encontrar uma espécie ou indivíduo. Não deve ser uma medida automática de qualidade, valor pessoal ou força absoluta.

Regras gerais:

- uma criatura comum bem desenvolvida pode ser útil e competitiva;
- uma criatura rara não deve vencer apenas por ser rara;
- transformações não devem ser obrigatórias para toda espécie;
- condições ambientais, vínculo, treino ou escolhas poderão ser considerados em caminhos futuros;
- “lendário” deve ser tratado como classificação especial de descoberta ou importância, não simplesmente como o último estágio universal de crescimento.

Os estágios, requisitos, níveis, atributos e probabilidades serão definidos em etapas posteriores.

---

## 10. Convivência, cuidado e combate

O cuidado continuará tendo lugar no projeto, mas não deverá transformar o jogo numa rotina punitiva. Necessidades como energia, saúde e bem-estar devem criar decisões e oportunidades de interação, sem exigir que o jogador esteja online constantemente.

O combate será uma atividade estratégica entre indivíduos. Ele deve respeitar atributos, afinidades, habilidades, estado e escolhas do jogador. Não será a única forma válida de progresso.

Além das batalhas, o universo poderá comportar:

- exploração e registo de habitats;
- atividades de cuidado e treinamento;
- desafios de habilidade;
- eventos sazonais e encontros especiais;
- missões cooperativas;
- disputas e torneios opcionais.

As modalidades e as regras exatas não fazem parte desta etapa.

---

## 11. Princípios permanentes de design

1. **Identidade própria:** nomes, criaturas, aparência, narrativa e regras do Tico serão originais.
2. **Respeito aos dados existentes:** nenhuma reformulação poderá apagar silenciosamente coleções, níveis, itens ou histórico.
3. **Indivíduos únicos:** capturar uma segunda criatura da mesma espécie não deve substituir a primeira.
4. **Equilíbrio:** raridade não será sinónimo de poder absoluto.
5. **Progressão justa:** evitar vantagens decisivas obtidas apenas por gasto ou repetição excessiva.
6. **Acessibilidade social:** funcionalidades centrais devem ser claras e utilizáveis em conversas de grupo.
7. **Expansão modular:** novas espécies, habitats e atividades devem poder ser adicionados sem reescrever o núcleo.
8. **Segurança transacional:** capturas, transferências, recompensas e batalhas precisam de proteção contra duplicidade e concorrência.
9. **Compatibilidade gradual:** interfaces antigas permanecerão funcionais durante a transição até existir migração testada.
10. **Diversão sem obrigação:** o jogador não deve ser punido de forma desproporcional por ficar temporariamente ausente.

---

## 12. Tratamento do Tico Pets atual

Na verificação de 16/12/2026, o código contém 11 definições ativas de personagens antigos e a pasta image/Pet contém 17 imagens. Seis imagens ainda não estão ligadas a definições ativas. Todos estes elementos são preservados como **Acervo Clássico**, separados do catálogo canónico de novas espécies. O inventário está em [00 — Acervo Clássico e assets](00-acervo-classico-e-assets.md).

Isso evita converter automaticamente pessoas reais em espécies do novo universo e permite que os dados antigos continuem reconhecíveis.

Durante a transição:

- os registros antigos continuarão identificáveis pelos seus campos e tipos atuais;
- indivíduos antigos não serão apagados nem substituídos por espécies novas;
- níveis, experiência, atributos, raridades, habilidades e histórico serão preservados;
- imagens e nomes antigos não serão associados a espécies novas sem uma decisão explícita;
- itens e identificadores antigos continuarão reconhecidos até existir uma estratégia de compatibilidade testada.

O código atual utiliza a carteira do grupo para manter os registros de personagem ativo e coleção, além de um identificador individual petId em parte dos registros. A definição futura de propriedade, coleção e migração deverá respeitar esse comportamento e ser tratada antes de qualquer alteração de esquema.

**Nenhuma migração, conversão em massa ou exclusão faz parte da Etapa 1.**

---

## 13. O que fica deliberadamente para as próximas etapas

| Tema | Etapa |
|---|---|
| Nome definitivo de espécies, regiões e instrumentos | 2 e 3 |
| Catálogo, atributos-base e raridades | 2 |
| Matriz de afinidades e interações | 2 e 5 |
| Habitats, encontros, spawns e sintonia | 3 |
| Propriedade, coleção, equipe e migração | 4 |
| Crescimento, transformações e caminhos evolutivos | 4 |
| Combate e balanceamento | 5 |
| Missões, eventos e progressão | 6 |
| Estrutura técnica definitiva | 7 |
| Testes, migração gradual e lançamento | 8 |

---

## 14. Critérios de conclusão da Etapa 1

A Etapa 1 será considerada aprovada quando houver concordância sobre:

- a identidade original do universo;
- a premissa de Teralume e da Ressonância, ou os nomes que os substituirão;
- o papel do explorador e da Rede Tico;
- a distinção entre espécie, indivíduo, companheiro e coleção;
- os princípios de descoberta, sintonia, crescimento e raridade;
- o destino do catálogo antigo;
- os princípios permanentes de preservação e equilíbrio.

A aprovação desta fundamentação não autoriza automaticamente alterações no código ou no banco de dados. Ela estabelece o referencial para desenhar o catálogo na Etapa 2.

---

## 15. Resumo executivo

Tico Creatures será um RPG social situado num universo original de fantasia moderna. Os jogadores atuarão como exploradores, descobrirão criaturas nativas de Teralume e construirão vínculos por meio de um sistema de sintonia. Cada criatura será um indivíduo com história e desenvolvimento próprios. Afinidades, habitats, raridade, crescimento e combate formarão um sistema coerente, mas nenhum deles será definido apenas para imitar outra franquia.

A prioridade é construir uma identidade forte e regras sustentáveis antes de implementar novas funcionalidades.
