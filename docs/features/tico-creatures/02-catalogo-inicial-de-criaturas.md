# Tico Creatures — Etapa 2: Catálogo inicial de criaturas

**Documento:** 02 — Catálogo inicial de criaturas  
**Versão:** 0.1 (proposta de catálogo)  
**Estado:** rascunho de design; espécies, nomes e valores sujeitos a validação  
**Dependência:** fundamentação do universo — Etapa 1  
**Escopo:** estrutura do catálogo, afinidades, raridades, atributos-base e primeiras espécies.  
**Fora do escopo:** código, banco de dados, imagens finais, probabilidades de spawn, captura, evoluções completas e fórmulas de combate.

---

## 1. Objetivo do catálogo

O catálogo define as espécies que existem no universo de Tico Creatures. Cada espécie precisa ter uma identidade própria, uma função ecológica reconhecível e uma proposta de jogo que não dependa apenas de números altos.

O catálogo global descreve espécies. A coleção de um jogador guarda indivíduos concretos dessas espécies. Não se deve criar um documento de espécie para cada captura.

A primeira versão propõe **12 espécies**, distribuídas igualmente pelas seis afinidades iniciais. É um conjunto pequeno o suficiente para equilibrar e testar, mas já oferece variedade de aparência, habitat e função.

Estas 12 espécies são candidatas à primeira enciclopédia do projeto; não significa que todas precisem aparecer de imediato na primeira versão jogável.

---

## 2. Princípios do catálogo

1. Cada espécie tem um identificador técnico estável, independente do nome apresentado.
2. O nome, o conceito visual e a descrição devem ser originais.
3. Cada espécie possui uma afinidade primária na versão inicial.
4. A afinidade expressa uma relação natural com a Ressonância, não uma personalidade obrigatória.
5. A raridade representa dificuldade e contexto de descoberta, não poder automático.
6. Os atributos-base têm orçamento equivalente para permitir comparação e balanceamento.
7. Habilidades são identidades mecânicas, mas seus números e efeitos finais serão definidos na etapa de combate.
8. Nenhuma espécie nova será associada às definições do Acervo Clássico ou às imagens pendentes de cadastro. O inventário de 11 definições ativas e seis assets sem definição está em 00-acervo-classico-e-assets.md.

---

## 3. Estrutura de uma espécie

Cada entrada do catálogo deverá conter, no mínimo:

| Campo conceitual | Finalidade |
|---|---|
| ID da espécie | Identificador técnico permanente |
| Número de catálogo | Posição de referência na enciclopédia |
| Nome | Nome próprio e original |
| Afinidade | Uma afinidade primária |
| Raridade | Categoria de descoberta |
| Conceito visual | Silhueta, materiais, cores e traços distintivos |
| Habitat | Ambiente preferencial |
| Comportamento | Padrões observáveis |
| Função de jogo | Tendência estratégica, não uma garantia de vitória |
| Atributos-base | Orçamento de Vigor, Ataque, Defesa e Agilidade |
| Habilidade-assinatura | Conceito de uma habilidade própria |
| Transformações | Referências futuras, quando definidas |

A estrutura acima é uma especificação de design. Não é ainda um esquema Mongoose ou contrato de API.

---

## 4. Afinidades

A primeira versão mantém seis afinidades:

| Afinidade | Princípio natural | Tendência estratégica |
|---|---|---|
| Chama | calor, impulso e transformação | pressão ofensiva |
| Maré | fluxo, adaptação e resistência | sustentação e resposta |
| Flora | crescimento, simbiose e renovação | recuperação e controle |
| Pulso | energia, vibração e movimento | velocidade e ritmo |
| Sombra | ocultação, mistério e percepção | efeitos e estratégia |
| Rocha | matéria, estabilidade e proteção | defesa e resistência |

### Regra inicial

Cada espécie do catálogo inicial terá uma única afinidade primária. Afinidades duplas ficam reservadas para uma expansão futura, depois de o sistema de vantagens e desvantagens ser testado.

Não será criada uma tabela de vantagem elemental nesta etapa. Ela deverá nascer da análise dos movimentos, funções e confrontos da etapa 5, para evitar relações arbitrárias.

---

## 5. Raridades

A proposta é utilizar quatro categorias próprias:

| Categoria | Significado no mundo | Princípio de disponibilidade |
|---|---|---|
| Comum | espécie adaptada a ambientes acessíveis | descoberta relativamente frequente |
| Incomum | espécie menos distribuída ou mais seletiva | exige condições ou habitat mais específico |
| Raro | espécie com distribuição limitada | encontro menos frequente e contexto restrito |
| Singular | espécie extraordinária, ligada a condições excepcionais | descoberta especial, sem garantia de força superior |

A raridade não adiciona pontos automaticamente aos atributos-base. Duas espécies com a mesma raridade podem ter funções e atributos muito diferentes; uma espécie comum bem desenvolvida deve continuar viável.

As probabilidades, limites por grupo, condições de encontro e proteções contra repetição serão definidas na etapa 3. A categoria Singular não deverá ser interpretada como espécie necessariamente única no mundo, a menos que uma regra narrativa específica venha a estabelecer isso.

---

## 6. Atributos-base de combate

A etapa 2 propõe quatro atributos de combate:

| Atributo | Função |
|---|---|
| Vigor | determina a reserva de resistência em batalha |
| Ataque | representa capacidade ofensiva |
| Defesa | representa capacidade de reduzir ou suportar dano |
| Agilidade | influencia ordem, iniciativa e ações dependentes de rapidez |

### Orçamento de atributos

- Cada espécie começa com um orçamento total de **200 pontos** distribuído pelos quatro atributos.
- O valor de cada atributo é uma referência-base da espécie, não o valor final de todos os indivíduos.
- A faixa de referência inicial será de 30 a 75 pontos por atributo.
- A raridade não altera esse total.
- Crescimento por nível, treino, personalidade, variação individual e efeitos temporários ainda não estão incluídos.

### Separação obrigatória: combate e cuidados

O campo legado health do Tico Pets atual representa uma condição de cuidado e bem-estar. Não deverá ser reaproveitado automaticamente como Vigor de combate.

O novo sistema deverá manter conceitos distintos:

- **Vigor de combate:** recurso que diminui durante uma batalha e pode ser recuperado conforme as regras de combate.
- **Saúde/cuidados:** estado geral da criatura fora do combate, associado a recuperação, higiene, alimentação e bem-estar.

Essa distinção é necessária para que uma batalha não seja interpretada como doença ou deterioração permanente da criatura.

### Compatibilidade com o sistema legado

O Tico Pets antigo utiliza os campos attack, defense e speed, com limites e cálculos próprios. Os valores propostos neste documento não devem ser escritos nesses campos antigos. Uma conversão só poderá ocorrer depois de um plano de migração, testes de equivalência e estratégia de reversão.

---

## 7. Primeira enciclopédia — 12 espécies candidatas

Os números são atributos-base preliminares. Cada linha soma 200 pontos. O papel indica uma direção para os testes de combate, não um resultado garantido.

### 001 — Cendril

- **Afinidade:** Chama
- **Raridade:** Comum
- **Conceito:** pequeno lagarto quadrúpede com placas escuras semelhantes a carvão e uma crista de brasas que ilumina quando se entusiasma.
- **Habitat:** campos quentes, encostas vulcânicas antigas e regiões de solo escuro.
- **Comportamento:** curioso e territorial apenas quando protege o seu abrigo; costuma aquecer pedras ao sol.
- **Função de jogo:** atacante equilibrado, com boa capacidade de pressão inicial.
- **Atributos-base:** Vigor 50 · Ataque 65 · Defesa 40 · Agilidade 45.
- **Habilidade-assinatura (conceito):** **Brasa Guardada** — concentra calor antes de libertar um ataque mais intenso.

### 002 — Fulgorim

- **Afinidade:** Chama
- **Raridade:** Incomum
- **Conceito:** criatura alada semelhante a uma mariposa, com asas translúcidas e pó luminoso que parece cinza incandescente.
- **Habitat:** clareiras mornas, campos de flores resistentes ao calor e áreas geotérmicas ao entardecer.
- **Comportamento:** evita confrontos diretos e deixa rastos luminosos durante deslocamentos curtos.
- **Função de jogo:** atacante ágil, mas fisicamente vulnerável.
- **Atributos-base:** Vigor 40 · Ataque 60 · Defesa 35 · Agilidade 65.
- **Habilidade-assinatura (conceito):** **Pó de Cinza** — espalha partículas quentes que dificultam a ação adversária.

### 003 — Lutrim

- **Afinidade:** Maré
- **Raridade:** Comum
- **Conceito:** pequeno mamífero aquático de corpo alongado, patas palmadas e uma cauda que forma ondas circulares quando nada.
- **Habitat:** rios limpos, lagoas e margens de riachos.
- **Comportamento:** sociável, brincalhão e observador; costuma guardar pequenos objetos encontrados na água.
- **Função de jogo:** criatura equilibrada, com boa adaptação e recuperação.
- **Atributos-base:** Vigor 55 · Ataque 45 · Defesa 45 · Agilidade 55.
- **Habilidade-assinatura (conceito):** **Correnteza** — usa o fluxo ao redor para reposicionar-se e responder.

### 004 — Nacoral

- **Afinidade:** Maré
- **Raridade:** Incomum
- **Conceito:** pequeno crustáceo de concha coralina, com marcas que mudam suavemente conforme a corrente de água.
- **Habitat:** estuários, recifes rasos e piscinas naturais.
- **Comportamento:** cauteloso e paciente; prefere observar antes de se aproximar.
- **Função de jogo:** defensor resistente, com ferramentas de proteção.
- **Atributos-base:** Vigor 65 · Ataque 40 · Defesa 65 · Agilidade 30.
- **Habilidade-assinatura (conceito):** **Concha de Maré** — fecha a carapaça e reduz o impacto de uma ameaça.

### 005 — Brotillo

- **Afinidade:** Flora
- **Raridade:** Comum
- **Conceito:** pequeno quadrúpede de orelhas largas, com um broto vivo entre as orelhas e raízes finas nas patas.
- **Habitat:** pradarias, jardins naturais e bordas de bosques.
- **Comportamento:** gentil e cooperativo; aproxima-se de áreas onde o solo está fértil.
- **Função de jogo:** suporte equilibrado, com potencial de recuperação.
- **Atributos-base:** Vigor 55 · Ataque 45 · Defesa 55 · Agilidade 45.
- **Habilidade-assinatura (conceito):** **Broto Curativo** — estimula crescimento vegetal para oferecer suporte.

### 006 — Musgato

- **Afinidade:** Flora
- **Raridade:** Raro
- **Conceito:** criatura felina de cauda espessa coberta por musgo, pequenas folhas e flores que variam conforme a estação.
- **Habitat:** florestas húmidas, troncos antigos e clareiras sombreadas.
- **Comportamento:** discreto e independente; permanece próximo de árvores antigas e evita áreas degradadas.
- **Função de jogo:** controlador versátil, com equilíbrio entre resistência e agilidade.
- **Atributos-base:** Vigor 50 · Ataque 45 · Defesa 50 · Agilidade 55.
- **Habilidade-assinatura (conceito):** **Véu de Esporos** — cria uma nuvem natural que altera o ritmo do confronto.

### 007 — Zuneco

- **Afinidade:** Pulso
- **Raridade:** Comum
- **Conceito:** pequeno roedor de orelhas compridas, com linhas luminosas que percorrem as patas quando corre.
- **Habitat:** campos abertos, bosques secos e regiões onde tempestades são frequentes.
- **Comportamento:** inquieto e sociável; comunica-se por pequenos estalos e movimentos rápidos.
- **Função de jogo:** especialista em velocidade e iniciativa.
- **Atributos-base:** Vigor 40 · Ataque 50 · Defesa 35 · Agilidade 75.
- **Habilidade-assinatura (conceito):** **Estalo Rápido** — acumula impulso para agir antes do adversário.

### 008 — Raiapisco

- **Afinidade:** Pulso
- **Raridade:** Incomum
- **Conceito:** pequeno réptil planador com membranas laterais e uma cauda que produz faíscas quando muda bruscamente de direção.
- **Habitat:** paredões, copas altas e regiões montanhosas após tempestades.
- **Comportamento:** audacioso e territorial durante a alimentação; percorre grandes distâncias planando.
- **Função de jogo:** atacante veloz com capacidade de reposicionamento.
- **Atributos-base:** Vigor 45 · Ataque 55 · Defesa 35 · Agilidade 65.
- **Habilidade-assinatura (conceito):** **Salto Condutor** — transforma movimento acumulado numa investida elétrica.

### 009 — Nimbreu

- **Afinidade:** Sombra
- **Raridade:** Incomum
- **Conceito:** criatura pequena de aparência felina e plumagem macia, com olhos claros que se destacam numa névoa baixa.
- **Habitat:** florestas enevoadas, vales frios e trilhas pouco iluminadas.
- **Comportamento:** silencioso e atento; aproxima-se de exploradores que não fazem movimentos bruscos.
- **Função de jogo:** estrategista equilibrado, orientado a efeitos e leitura do adversário.
- **Atributos-base:** Vigor 50 · Ataque 50 · Defesa 40 · Agilidade 60.
- **Habilidade-assinatura (conceito):** **Névoa Silenciosa** — reduz a clareza das intenções e dificulta prever a próxima ação.

### 010 — Umbravox

- **Afinidade:** Sombra
- **Raridade:** Singular
- **Conceito:** criatura semelhante a uma raposa de pelo escuro, com marcas fosforescentes discretas e uma cauda que se desfaz visualmente em partículas de névoa.
- **Habitat:** ruínas cobertas pela vegetação e cavernas com registos antigos de Ressonância.
- **Comportamento:** extremamente reservado; aparece em condições pouco compreendidas e raramente permanece no mesmo local.
- **Função de jogo:** estrategista ofensivo, mas não deve dominar todos os confrontos por sua raridade.
- **Atributos-base:** Vigor 45 · Ataque 65 · Defesa 35 · Agilidade 55.
- **Habilidade-assinatura (conceito):** **Eco Velado** — deixa uma manifestação ilusória que interfere na resposta adversária.

### 011 — Pedrux

- **Afinidade:** Rocha
- **Raridade:** Comum
- **Conceito:** pequeno animal semelhante a um tatu, com placas arredondadas de pedra lisa e focinho curto.
- **Habitat:** campos pedregosos, encostas e solos ricos em minerais.
- **Comportamento:** paciente e trabalhador; escava pequenos abrigos e recolhe pedras que considera interessantes.
- **Função de jogo:** defensor acessível, resistente e previsível.
- **Atributos-base:** Vigor 70 · Ataque 35 · Defesa 65 · Agilidade 30.
- **Habilidade-assinatura (conceito):** **Carapaça Compacta** — concentra a estrutura das placas para suportar impacto.

### 012 — Geodino

- **Afinidade:** Rocha
- **Raridade:** Raro
- **Conceito:** pequeno besouro de carapaça geológica, com cristais opacos que refratam a luz em padrões geométricos.
- **Habitat:** cavernas minerais, grutas e regiões com formações cristalinas.
- **Comportamento:** metódico e reservado; modifica o próprio abrigo com fragmentos minerais.
- **Função de jogo:** defensor técnico, com potencial de preparar respostas.
- **Atributos-base:** Vigor 60 · Ataque 45 · Defesa 65 · Agilidade 30.
- **Habilidade-assinatura (conceito):** **Núcleo Prismático** — distribui a energia recebida pela carapaça para estabilizar a defesa.

---

## 8. Distribuição e verificação do conjunto

### Distribuição por afinidade

| Afinidade | Espécies | Quantidade |
|---|---|---:|
| Chama | Cendril, Fulgorim | 2 |
| Maré | Lutrim, Nacoral | 2 |
| Flora | Brotillo, Musgato | 2 |
| Pulso | Zuneco, Raiapisco | 2 |
| Sombra | Nimbreu, Umbravox | 2 |
| Rocha | Pedrux, Geodino | 2 |
| **Total** |  | **12** |

### Distribuição por raridade

| Raridade | Espécies | Quantidade |
|---|---|---:|
| Comum | Cendril, Lutrim, Brotillo, Zuneco, Pedrux | 5 |
| Incomum | Fulgorim, Nacoral, Raiapisco, Nimbreu | 4 |
| Raro | Musgato, Geodino | 2 |
| Singular | Umbravox | 1 |
| **Total** |  | **12** |

### Auditoria matemática preliminar

As 12 espécies têm orçamento base de 200 pontos. A distribuição deve ser validada por simulações antes de ser considerada balanceada. O orçamento igual é apenas um mecanismo de controlo inicial: não prova que todos os perfis têm força equivalente.

---

## 9. Identificadores e preservação do legado

IDs propostos, independentes dos nomes apresentados:

- tc_chama_cendril
- tc_chama_fulgorim
- tc_mare_lutrim
- tc_mare_nacoral
- tc_flora_brotillo
- tc_flora_musgato
- tc_pulso_zuneco
- tc_pulso_raiapisco
- tc_sombra_nimbreu
- tc_sombra_umbravox
- tc_rocha_pedrux
- tc_rocha_geodino

Os IDs são propostas de trabalho. Depois de aprovados e publicados em dados reais, não devem ser reutilizados nem alterados sem migração explícita.

### Limites de compatibilidade

- O campo legado type identifica atualmente personagens antigos. Não será reaproveitado para armazenar os novos IDs sem camada de compatibilidade.
- O novo catálogo deve ser independente dos documentos de carteira dos jogadores.
- Os indivíduos devem referenciar uma espécie através de um ID estável.
- Os nomes de espécies podem ser ajustados antes do lançamento, mas o identificador só deve ser finalizado depois da aprovação.
- As 11 definições antigas continuam no Acervo Clássico; seis imagens adicionais sem definição ativa também ficam preservadas e aguardam cadastro explícito.

---

## 10. Decisões ainda em aberto

1. Aprovar ou renomear cada uma das 12 espécies.
2. Confirmar se todas as seis afinidades permanecem no primeiro lançamento.
3. Validar se quatro atributos de combate são suficientes.
4. Confirmar se o orçamento-base de 200 pontos é adequado.
5. Decidir se cada espécie terá uma ou mais transformações e se alguma poderá não transformar.
6. Definir estilo visual e direção de arte final para as fichas e imagens.
7. Definir quais espécies estarão disponíveis no primeiro ciclo de lançamento.

As decisões acima não devem ser resolvidas por conveniência de implementação. Devem ser avaliadas por identidade, clareza, diversidade e equilíbrio.

---

## 11. Critérios de conclusão da Etapa 2

A etapa será considerada concluída quando:

- o modelo conceitual dos dados de espécie estiver aprovado;
- as afinidades e suas responsabilidades estiverem definidas;
- as categorias de raridade tiverem critérios claros;
- os atributos-base e sua relação com a saúde de cuidados estiverem aprovados;
- existir um primeiro conjunto de espécies com identidade visual e ecológica distinta;
- cada espécie tiver identificador, afinidade, raridade e perfil inicial;
- houver critérios para expansão do catálogo sem alterar IDs de espécies já publicadas.

A aprovação deste documento ainda não autoriza implementar captura, combate, evolução, novos modelos ou migração de dados. Isso dependerá das etapas correspondentes.

---

## 12. Resumo executivo

A primeira proposta de catálogo de Tico Creatures contém 12 espécies originais, duas por afinidade, com quatro categorias de raridade e quatro atributos de combate. Cada espécie tem conceito visual, habitat, comportamento, papel estratégico e habilidade-assinatura temática.

O orçamento total de 200 pontos por espécie oferece uma base inicial de comparação, enquanto a separação entre Vigor de combate e saúde/cuidados impede que os novos conceitos sejam confundidos com os campos legados do Tico Pets.

O catálogo é uma proposta criativa e técnica para discussão e balanceamento, não uma implementação pronta.
