# Tico Creatures — Etapa 3: Captura e Exploração

**Documento:** 03 — Captura e Exploração  
**Versão:** 0.2 (design proposto + registo de implementação local)  
**Estado:** design 0.1 sujeito a validação; Lote D implementado localmente, ainda sem integração de produção  
**Dependências:** Etapas 1 e 2 continuam como propostas; o código usa o catálogo candidato actual  
**Escopo:** regiões, habitats, encontros, captura, estados, regras de integridade e implementação local dos comandos-base.  
**Fora do escopo deste lote:** scheduler automático, esferas especiais/inventário, activos gráficos oficiais, validação contra MongoDB real, migração e ativação de grupos.

---
## 1. Objetivo da etapa

Definir como os jogadores encontram criaturas em Teralume, como os encontros são apresentados ao grupo e como uma tentativa de sintonia transforma um encontro selvagem num indivíduo da coleção.

O fluxo deverá manter a dimensão social que já existe no Tico Pets: um encontro pode ser anunciado num grupo e os seus membros podem disputar a oportunidade de criar o primeiro vínculo. Ao mesmo tempo, a nova mecânica deve ter contexto ecológico, regras previsíveis e proteção contra concorrência, repetição de mensagens e falhas de persistência.

A regra principal é:

> Um encontro é um acontecimento persistente, partilhado por um grupo e resolvido uma única vez por tentativa. Uma captura bem-sucedida cria um indivíduo novo; nunca substitui uma criatura que já pertence a alguém.

---

## 2. Diagnóstico do fluxo atual

A implementação existente foi consultada em pets.js, PetSpawn.js, petRpg.js e no scheduler.

| Comportamento atual | Constatação |
|---|---|
| Escopo do spawn | Um personagem selvagem ativo por grupo |
| Persistência | MongoDB através do modelo PetSpawn |
| Fonte de verdade | Registro persistente; mapa em memória funciona como apoio local |
| Intervalo automático | 30 minutos entre spawns por grupo |
| Verificação do scheduler | A cada 30 segundos (futuro) |
| Atualização da lista de grupos | No máximo a cada 10 minutos |
| Validade de um encontro | Uma hora |
| Pausa automática | 22:00–09:00 (futuro) |
| Fuso horário | America/Sao_Paulo |
| Ativação automática | Exige configuração de spawn ativa no grupo e bot apto a receber mensagens |
| Invocação manual | Administrador pode invocar um encontro fora da pausa noturna |
| Captura | Um jogador vence a reserva e os demais recebem aviso de que o encontro foi reservado |
| Itens antigos | pokebola, superbola e ultrabola são reconhecidos por aliases de Esfera Íris, Aurora e Eclipse |
| Coleção | Atualmente é mantida por carteira de jogador no grupo |

A implementação já contém mecanismos úteis: reserva atómica por timestamp, verificação de validade, devolução de item quando outro jogador ganha a reserva e tentativa de restaurar o encontro caso a gravação da coleção falhe.

### Fragilidade identificada

O fluxo atual remove o personagem selvagem do registro antes de calcular o resultado aleatório da captura. Se a tentativa falha, a mensagem informa que o personagem fugiu e o encontro termina. A criatura não permanece disponível para uma nova tentativa.

O novo desenho substituirá esta sequência por estados persistidos e uma reserva temporária. A tentativa só deverá encerrar o encontro quando houver sucesso, fuga determinada pelas regras ou expiração válida.

---

## 3. Regiões de exploração

A proposta inicial contém seis habitats regulares e uma área excepcional. Cada habitat possui uma identidade ambiental e um conjunto de espécies compatíveis.

| Região | Ambiente | Espécies associadas |
|---|---|---|
| Campos de Braseiro | campos quentes, rocha escura e encostas antigas | Cendril, Fulgorim |
| Delta das Conchas | rios, estuários, lagoas e recifes rasos | Lutrim, Nacoral |
| Bosque de Raízes | pradarias férteis, bosques e florestas húmidas | Brotillo, Musgato |
| Serra dos Estalos | campos abertos, paredões e copas altas sujeitas a tempestades | Zuneco, Raiapisco |
| Vale da Neblina | vales frios, florestas enevoadas e trilhas pouco iluminadas | Nimbreu |
| Grutas de Geodo | cavernas minerais, encostas e campos pedregosos | Pedrux, Geodino |
| Ruínas do Eco | ruínas antigas e cavernas com manifestações incomuns de Ressonância | Umbravox |

A região determina quais espécies podem aparecer. A afinidade não deve ser usada como substituto do habitat: uma criatura de Chama não precisa surgir apenas num vulcão, e uma criatura de Rocha não precisa viver exclusivamente em cavernas.

### 3.1 Área excepcional

As Ruínas do Eco não participam do ciclo comum de spawns no primeiro lançamento. São um local de descoberta especial, reservado a eventos, pistas ou condições de exploração que serão definidos em progressão.

Umbravox, classificado provisoriamente como Singular, não aparece em sorteios automáticos comuns. A sua descoberta deve ser rara por contexto e narrativa, e não apenas por uma percentagem minúscula no mesmo sorteio de sempre.

---

## 4. Como o grupo explora

O primeiro lançamento preservará o formato social atual: cada grupo tem um encontro partilhado de cada vez.

### Proposta de funcionamento inicial

1. Cada grupo recebe uma região ativa de exploração.
2. O habitat é escolhido por uma rotação controlada no ciclo de exploração, sem exigir que todos os membros configurem preferências individuais.
3. No Lote D, um administrador inicia manualmente a expedição; não existe ainda scheduler automático.
4. O sistema escolhe uma espécie compatível com o habitat.
5. O encontro é guardado antes de ser anunciado.
6. O grupo recebe a criatura, o habitat, a raridade, uma descrição e o prazo de permanência.
7. Os membros podem consultar o encontro e tentar estabelecer sintonia.
8. O encontro termina após captura, fuga válida ou expiração.

A rotação implementada é determinística a partir do último habitat persistido no histórico de encontros do grupo. A sequência avança apenas quando um novo encontro é criado; não depende de memória local.

### Evolução futura

Depois do ciclo inicial estar estável, a exploração poderá incluir escolha de expedições, votação do grupo, mapas, condições climáticas, horários e eventos regionais. Essas funcionalidades não são necessárias para a primeira versão.

---

## 5. Seleção de espécies e raridade

Na nova enciclopédia, a raridade pertence à espécie. Não será sorteada separadamente e atribuída aleatoriamente a qualquer espécie.

O algoritmo de encontro deverá seguir esta ordem:

1. identificar o habitat ativo;
2. obter apenas as espécies que podem viver nesse habitat;
3. remover espécies bloqueadas por condições de evento ou descoberta;
4. selecionar uma espécie de acordo com pesos documentados;
5. atribuir ao encontro a raridade definida no catálogo dessa espécie.

Isso corrige uma limitação do sistema antigo, que escolhe o personagem e a raridade em sorteios independentes.

### Pesos de referência para o ciclo regular

Os pesos abaixo são apenas ponto de partida para espécies elegíveis no habitat:

| Raridade | Peso relativo proposto |
|---|---:|
| Comum | 60 |
| Incomum | 28 |
| Raro | 12 |
| Singular | 0 no ciclo regular |

O valor representa peso relativo, não uma garantia de probabilidade final. Se um habitat não possuir uma espécie de determinada raridade, o peso ausente é redistribuído entre as espécies elegíveis.

A categoria Singular é reservada a encontros com condições próprias e não entra no ciclo regular. Os pesos finais deverão ser testados com simulação antes da implementação.

---

## 6. Estados de um encontro

Cada encontro deverá ter uma identidade única e um estado persistente.

| Estado | Significado | Próximo estado possível |
|---|---|---|
| ACTIVE | Criatura disponível para interação | RESERVED, EXPIRED |
| RESERVED | Um jogador está a resolver uma tentativa | ACTIVE, CAPTURED, ESCAPED |
| CAPTURED | Uma captura foi confirmada | Estado final |
| ESCAPED | A criatura deixou o local após uma falha ou evento | Estado final |
| EXPIRED | O prazo terminou sem captura | Estado final |

### Regras de estado

- Só um encontro ACTIVE pode aceitar uma nova reserva.
- Uma reserva tem um prazo curto e não bloqueia o grupo indefinidamente.
- Se a reserva expirar sem conclusão, o encontro regressa a ACTIVE, desde que o encontro geral ainda seja válido.
- Uma reserva não pode ser confirmada por um jogador diferente daquele que a obteve.
- CAPTURED, ESCAPED e EXPIRED são estados terminais e não podem voltar a ACTIVE.
- A limpeza do mapa em memória não substitui a atualização do estado persistente.
- Um encontro já encerrado não pode gerar outro indivíduo pela repetição da mesma mensagem.

### Tentativas por encontro

Regras implementadas no Lote D (ainda sujeitas à validação de design):

- Cada jogador pode fazer uma tentativa válida por encontro.
- Um encontro regular admite até três tentativas válidas no total.
- Se todas falharem, o encontro termina em ESCAPED.
- Uma falha antes do limite devolve o encontro a ACTIVE, para permitir que outro membro tente.
- Uma falha de infraestrutura não conta como tentativa de jogo e deve libertar a reserva.
- Uma corrida perdida na reserva não consome o item do jogador; se o item tiver sido debitado previamente, deve ser devolvido.

Este limite preserva a disputa social sem permitir tentativas ilimitadas no mesmo encontro.

---

## 7. Instrumentos de sintonia

Os nomes antigos das esferas são mantidos como proposta para a identidade do Tico. O conceito é de instrumentos que estabilizam a Ressonância durante o primeiro vínculo.

| Instrumento | Nome de apresentação | Bónus preliminar |
|---|---|---:|
| Esfera Íris | Sintonia básica | +10 pontos percentuais |
| Esfera Aurora | Sintonia aprimorada | +20 pontos percentuais |
| Esfera Eclipse | Sintonia avançada | +35 pontos percentuais |

A tentativa sem instrumento especial é a única disponível no Lote D e não consome item adicional. As Esferas Íris, Aurora e Eclipse permanecem apenas como proposta: ainda não existe ledger de inventário Tico Creatures para garantir débito, estorno e idempotência sem tocar no inventário legado.

### Compatibilidade com o inventário legado

O sistema antigo reconhece as chaves pokebola, superbola e ultrabola e os aliases iris, aurora e eclipse. Esses identificadores devem continuar reconhecidos durante a transição.

A nova implementação deverá separar a chave interna do item e o nome apresentado ao jogador. Não se deve renomear, eliminar ou converter itens antigos em massa nesta etapa.

### Regras de consumo

- O item especial só é debitado quando uma tentativa válida é efetivamente iniciada.
- Se outro jogador já reservou o encontro, não deve haver consumo.
- Se houver falha de banco ou de processamento, o item deverá ser estornado ou a operação retomada de forma idempotente.
- Uma tentativa concluída com falha de captura consome o instrumento utilizado.
- O sistema não deve permitir saldo negativo ou consumo duplicado por mensagens repetidas.

---

## 8. Chance de sintonia

A proposta inicial usa a raridade como ponto de partida, sem tornar a raridade equivalente a poder.

| Raridade | Chance-base preliminar |
|---|---:|
| Comum | 75% |
| Incomum | 58% |
| Raro | 38% |
| Singular | 18% |

A fórmula conceitual será:

**Chance final = chance-base da espécie + bónus do instrumento + modificadores explicitamente definidos.**

Limites propostos:

- Chance mínima: 5%.
- Chance máxima: 95%.
- Nenhum instrumento garante captura.
- Modificadores de habitat, evento ou condição só serão adicionados se forem legíveis e justificáveis.
- O resultado aleatório deve ser calculado uma única vez por tentativa e persistido com o resultado da operação, para impedir que o mesmo pedido seja resolvido de maneira diferente numa repetição.

As chances-base estão implementadas no Lote D com os valores propostos, mas continuam provisórias e não aprovadas como balanceamento final. Devem ser reavaliadas por simulações antes de qualquer piloto.

---

## 9. Fluxo de tentativa e captura

A sequência técnica recomendada será:

1. Ler o encontro persistente e validar o grupo, o proprietário, o estado e o prazo.
2. Validar se o jogador já tentou capturá-lo.
3. Confirmar que o pedido não solicita uma esfera especial; o Lote D aceita apenas `NONE` e não altera inventários.
4. Criar um identificador único para a tentativa.
5. Reservar o encontro por actualização condicional atómica, com token e prazo curto.
6. Persistir na reserva o resultado aleatório e a chance, calculados uma única vez; não há débito de instrumento neste lote.
7. Calcular uma única vez o resultado e persistir a decisão.
8. Em caso de sucesso, encerrar o encontro e materializar um indivíduo com ID próprio e referência única ao encontro de origem.
9. Marcar o encontro como CAPTURED e registar o vencedor.
10. Em caso de falha, devolver o encontro a ACTIVE ou encerrá-lo como ESCAPED após a terceira tentativa; falhas técnicas não contam.
11. Enviar a resposta ao grupo com o resultado persistido.

### Integridade e idempotência

A implementação do Lote D garante no código local:

- um único vencedor por encontro;
- uma única concessão de indivíduo por encontro;
- uma única tentativa válida por explorador e encontro, com chave idempotente por mensagem;
- nenhuma cobrança ou alteração de inventário neste lote;
- repetição de uma mensagem com o mesmo identificador sem duplicar a operação;
- recuperação de reservas abandonadas após falha ou reinício;
- registo de auditoria suficiente para investigar uma captura disputada.

A captura usa actualizações condicionais, token de reserva, histórico persistente, índice único de vaga por grupo e índice único de criatura por encontro. A confirmação do encontro precede a criação do indivíduo; se esta falhar, a captura fica em estado recuperável; uma consulta posterior ou a criação do encontro seguinte tenta materializar a criatura. Não foi testada ligação, transação ou criação de índices em MongoDB real.

O indivíduo capturado é gravado no modelo novo `Creature`. O Lote D não escreve nos campos antigos `pet` ou `pets` da `CarteiraGrupo`, nem altera o inventário do Tico Pets.

---

## 10. Prazos e calendário de spawn

O Lote D aplica cooldown de 30 minutos e validade de uma hora nas expedições manuais. Os restantes parâmetros abaixo descrevem o scheduler futuro e não estão implementados:

| Regra | Valor inicial |
|---|---|
| Intervalo mínimo entre spawns do grupo | 30 minutos (cooldown manual implementado no Lote D) |
| Verificação do scheduler | 30 segundos (futuro) |
| Atualização da lista de grupos | 10 minutos (futuro) |
| Duração de um encontro | 1 hora (implementado no Lote D) |
| Pausa dos spawns automáticos | 22:00–09:00 (futuro) |
| Fuso horário | America/Sao_Paulo (futuro scheduler) |
| Invocação manual por administrador | `!expedicao`; exige administrador, grupo autorizado e cooldown |

A pausa noturna suspende apenas a criação automática de encontros. Não deverá apagar um encontro já ativo nem bloquear uma tentativa de sintonia válida durante o prazo de permanência, a menos que uma regra futura estabeleça o contrário.

A configuração de spawn automático e a elegibilidade do bot no grupo continuam a ser respeitadas. A invocação manual permanece uma ferramenta administrativa e não uma forma normal de progressão.

Os valores devem ser revistos depois de observar métricas reais de frequência, participação e distribuição de capturas.

---

## 11. Mensagem de encontro

O cartão textual implementado no Lote D contém nome, habitat, afinidade, raridade, descrição comportamental, prazo e instrução de sintonia. O catálogo ainda não fornece activos gráficos oficiais para estas espécies; imagens ficam para uma etapa própria. A apresentação futura deverá conter:

- nome e imagem oficial da espécie;
- nome da região e habitat;
- afinidade e raridade;
- frase curta sobre comportamento;
- prazo restante;
- instrução de como consultar e tentar sintonia.

O anúncio deve explicar que o encontro é partilhado pelo grupo e que o primeiro sucesso confirmado cria o indivíduo. Não deverá afirmar que a raridade garante força ou que determinado instrumento garante captura.

A interface interativa poderá oferecer a escolha do instrumento, mas o comando em texto continuará disponível para acessibilidade e compatibilidade.

---

## 12. Comandos: direção futura

Os comandos legados continuam funcionais durante a transição. Os comandos do Lote D são:

| Intenção | Comando futuro sugerido | Observação |
|---|---|---|
| Ver região e estado de exploração | !terralume ou !encontro | Consulta o encontro persistente e o habitat actual; `!explorar` continua reservado ao alias antigo de mineração/garimpo |
| Listar regiões descobertas | !regioes | Consulta o mapa disponível |
| Consultar a enciclopédia | !criaturas | Consulta espécies conhecidas |
| Tentar sintonia | !sintonizar | Inicia uma tentativa no encontro ativo |
| Consultar encontro | !encontro | Mostra o encontro e o tempo restante |
| Iniciar encontro manual | !expedicao | Implementado para administradores; sujeito à activação explícita do grupo e ao cooldown |

`!terralume`, `!encontro`, `!sintonizar` e `!expedicao` estão ligados ao router. A funcionalidade exige `TICO_CREATURES_EXPLORATION_ENABLED=true` e o groupId em `TICO_CREATURES_EXPLORATION_GROUPS`. A flag permanece desligada por padrão. `!regioes` e o scheduler automático continuam pendentes.

---

## 13. Compatibilidade com Tico Pets

A migração deverá ser gradual e manter dois domínios reconhecíveis:

### Acervo Clássico

- As 11 definições ativas do catálogo antigo mantêm tipos, imagens e raridades; seis assets adicionais sem definição ativa ficam documentados como candidatos pendentes.
- Os registos de coleção e os identificadores petId continuam válidos.
- As chaves antigas de itens de captura continuam aceites.
- O atual comando de captura permanece ativo até a nova experiência substituir as rotas de forma testada.

### Tico Creatures

- Utiliza IDs de espécie do novo catálogo.
- Cada captura gera um indivíduo próprio e aponta para uma espécie.
- Encontros são documentos separados dos indivíduos capturados.
- Raridades novas não são convertidas automaticamente de COMUM, RARO, ULTRA-RARO e LENDÁRIO.
- O novo sistema não escreve nos campos antigos de personagens.
- Uma camada de compatibilidade decide como apresentar o Acervo Clássico enquanto os dois sistemas coexistirem.

Nenhuma coleção, item ou registo antigo será apagado nesta etapa.

---

## 14. Métricas para equilíbrio após lançamento

Antes de alterar pesos e chances, o sistema deverá recolher métricas agregadas sem expor dados pessoais desnecessários:

- encontros gerados por habitat;
- distribuição de espécies encontradas;
- tentativas por encontro;
- taxa de sucesso por raridade e instrumento;
- encontros expirados sem tentativa;
- encontros que terminam por limite de falhas;
- falhas técnicas, reservas expiradas e estornos;
- participação por grupo e horário.

Essas métricas permitirão ajustar frequência e chances com base em dados, não em impressões isoladas.

---

## 15. Critérios de conclusão da Etapa 3

A etapa será considerada aprovada quando houver concordância sobre:

- os seis habitats regulares e a área excepcional;
- a associação inicial entre espécies e habitats;
- o modelo de exploração partilhada por grupo;
- o ciclo de encontros e os seus prazos;
- as categorias de raridade no sorteio;
- a reserva e os estados de um encontro;
- limites de tentativas por encontro;
- instrumentos, bónus e consumo;
- chances-base e limites;
- a proteção contra duplicidade e falhas;
- a separação entre Tico Pets legado e Tico Creatures.

A aprovação deste documento ainda não autoriza alterar handlers, modelos, scheduler, inventários ou dados do banco. A implementação local do fluxo-base foi realizada no Lote D; a integração real com MongoDB, o scheduler e o piloto permanecem bloqueados até passarem pelos portões de qualidade e aprovação.

---

## 16. Resumo executivo e estado do Lote D

A exploração utiliza encontros partilhados por grupo, habitats coerentes com a enciclopédia, seleção de espécies baseada na região e raridade fixa por espécie. Os seis habitats regulares alimentam o ciclo comum; as Ruínas do Eco e Umbravox ficam fora do sorteio normal.

O Lote D implementa localmente o modelo persistente de encontro, a vaga única por grupo, reserva de 30 segundos, expiração de uma hora, cooldown de 30 minutos, até três tentativas por jogadores distintos e captura idempotente com recuperação do indivíduo. As chances-base e pesos estão no código, mas mantêm estatuto provisório.

Os comandos `!terralume`, `!encontro`, `!sintonizar` e `!expedicao` estão registados. A expedição exige administrador. Toda a exploração permanece desligada por padrão e requer allowlist explícita de grupos. `!explorar` não foi alterado por já pertencer ao fluxo de mineração/garimpo.

As esferas especiais não estão disponíveis nesta versão: não existe ainda ledger de inventário próprio. A captura actual usa `NONE`, sem consumir itens. Não há scheduler automático, activos gráficos oficiais, ligação a MongoDB real, criação real dos índices, migração, activação, reinício ou publicação.