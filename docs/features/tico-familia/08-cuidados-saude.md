# Tico Família — cuidados individuais, inventário e saúde

**Estado:** cuidados individuais, selecção por nome, descanso persistido e inventário familiar implementados; validação concluída nesta branch.
**Regra principal:** cada cuidado selecciona uma criança pelo nome e afecta apenas o atributo correspondente. Não existe mais um comando que recupere todos os atributos em conjunto.

## 1. Comandos públicos

| Comando | Efeito | Consumo |
|---|---|---|
| `!alimentarfilho <nome>` | Recupera fome. | O sistema escolhe aleatoriamente um alimento infantil disponível no inventário familiar. |
| `!dormirfilho <nome>` | Inicia duas horas de descanso; ao concluir recupera até 40 pontos de sono. | Nenhum item. |
| `!carinhofilho <nome>` | Recupera felicidade. | Nenhum item. |
| `!brincarfilho <nome> <brinquedo>` | Recupera alegria. | Um brinquedo infantil do inventário familiar. |
| `!remediofil <nome>` | Trata a doença e redefine os quatro atributos para 60. | 300 Pratas pela carteira central. |
| `!renomearfilho "nome actual" | novo nome` | Altera o nome da criança identificada. | Nenhum item. |

O antigo `!cuidarfilho` foi removido do Router, da fachada pública e dos menus. O sistema não executa cuidados em lote. Se não houver alimentos no inventário, o comando orienta a pessoa a comprar artigos em `!lojafamilia`.

### Identificação pelo nome

- A criança é seleccionada pelo nome completo, sem número ou posição da lista.
- A comparação ignora maiúsculas/minúsculas, acentos e espaços repetidos.
- Nomes repetidos são apresentados com um complemento legível (origem, sexo, data e código curto); use o identificador completo exibido para seleccionar a criança exacta. O Tico nunca escolhe a criança aleatoriamente; apenas o alimento é escolhido automaticamente.
- Renomear exige o nome actual e o novo nome, separados por `|`.
- O novo nome não pode já pertencer a outro filho do mesmo responsável no grupo.
- Exemplos com nomes compostos devem usar aspas.

Exemplos:
```text
!alimentarfilho "Maria Clara"
!dormirfilho "Maria Clara"
!carinhofilho "Maria Clara"
!brincarfilho "Maria Clara" blocos
!remediofil "Maria Clara"
!renomearfilho "Maria Clara" | Mariana
```

## 2. Regras de recuperação e cooldown

Cada acção tem um cooldown próprio, por filho. Os cooldowns não se bloqueiam entre si.

| Acção | Atributo | Recuperação | Cooldown |
|---|---|---:|---:|
| Alimentar | Fome | Conforme o alimento | 30 minutos |
| Dormir | Sono | +40 ao terminar o descanso | 4 horas entre inícios |
| Carinho | Felicidade | +20 | 30 minutos |
| Brincar | Alegria | Conforme o brinquedo | 30 minutos |

Todos os atributos continuam limitados ao intervalo de 0 a 100. Se o atributo já estiver em 100, o comando não consome um item nem inicia uma acção desnecessária.

O responsável também precisa estar elegível pela regra de guarda. Quando o casal está junto, a guarda é partilhada. Quando está separado, só o responsável que detém a guarda actual pode executar o cuidado.

## 3. Descanso

`!dormirfilho <nome>` inicia um descanso persistido de duas horas. O filho não recebe imediatamente os 40 pontos: a recuperação só acontece quando o fim do descanso é atingido.

- O início e o fim ficam registados no documento `Filho`.
- O descanso continua a contar mesmo que o bot seja reiniciado ou fique offline.
- Os ciclos de decaimento que ocorrem dentro do período de descanso não reduzem o atributo sono.
- Se o ciclo de vida executar depois do fim previsto, só desconta os ciclos posteriores ao descanso antes de aplicar a recuperação.
- A conclusão é condicional e atómica: uma execução concorrente não pode conceder a recuperação duas vezes.
- A conclusão é processada pelo Tico Scheduler central e também durante consultas/ações que actualizam o ciclo de vida; não é criado um timer por criança.

## 4. Loja e inventário da família

A categoria `!lojafamilia` foi adicionada à loja central. Os artigos são comprados com o comando `!buy <item>`, pela mesma carteira e pelo mecanismo central de compra do Tico.

### Alimentos infantis

| Item | Preço | Recuperação de fome |
|---|---:|---:|
| `papinha` | 35 Pratas | +30 |
| `leiteinfantil` | 25 Pratas | +20 |
| `frutas` | 30 Pratas | +25 |
| `sopa` | 45 Pratas | +35 |
| `refeicao` | 65 Pratas | +45 |

### Brinquedos infantis

| Item | Preço | Recuperação de alegria |
|---|---:|---:|
| `blocos` | 40 Pratas | +20 |
| `bolainfantil` | 30 Pratas | +15 |
| `boneca` | 65 Pratas | +20 |
| `peluciafamilia` | 55 Pratas | +15 |
| `livroinfantil` | 45 Pratas | +10 |

Exemplo de utilização:
1. `!lojafamilia` — consultar o catálogo e os preços.
2. `!buy papinha` — comprar uma unidade.
3. `!inventario` — confirmar os artigos disponíveis.
4. `!alimentarfilho "Maria Clara"` — utilizar uma unidade para alimentar a criança.

Os artigos ficam no campo `CarteiraGrupo.itensFamilia`, por utilizador e grupo. Não são guardados no inventário geral do utilizador nem em `itensPets`; portanto, comida e brinquedos infantis não se misturam com artigos dos Pets.

O consumo é condicional: a unidade só é retirada se existir stock. Se a actualização do filho falhar depois do consumo, o serviço tenta devolver o item. Uma falha no estorno é marcada como erro crítico para conferência administrativa. O checkout continua a utilizar `comprarComGold`, a carteira central e a política de impostos existente.

## 5. Decaimento dos atributos

O decaimento mantém-se a cada 30 minutos:

| Atributo | Perda por ciclo |
|---|---:|
| Felicidade | −10 |
| Fome | −15 |
| Sono | −10 |
| Alegria | −10 |

A doença continua a ser activada quando felicidade chega a zero; os outros atributos a zero, isoladamente, não activam a doença.

## 6. Arquitectura

- `src/services/familia/nome-filho.js`: normalização e selecção única de uma criança pelo nome.
- `src/services/familia/cuidados.service.js`: regras das quatro acções, cooldown, guarda, consumo e compensação.
- `src/services/familia/saude.service.js`: tratamento direccionado pelo nome e cobrança pela carteira central.
- `src/repositories/familia/filho.repository.js`: actualizações atómicas por atributo, início/conclusão do descanso e consumo/devolução de inventário familiar.
- `src/models/relationships/Filho.js`: timestamps independentes para alimento, sono, carinho e brincadeira, além do estado de descanso.
- `src/models/groups/CarteiraGrupo.js`: Map `itensFamilia` independente de `itensPets`.
- `src/config/economia.js` e `src/handlers/diversao/economia/loja.js`: catálogo, categoria familiar, checkout e exposição do inventário.
- `src/handlers/familia/cuidados.js`: parsing e respostas dos comandos.
- `src/handlers/familia/consultas.js`: listagem sem índices numéricos e renomeação por nome.
- `src/router.js`: rotas dos quatro cuidados e da categoria `lojafamilia`.

A resolução de nomes é partilhada por cuidados, remédio e renomeação. A carteira, as compras, o scheduler, as mensagens e a identidade PN/LID reutilizam as APIs centrais do Tico.

## 7. Testes de domínio

A cobertura específica verifica:
- selecção por nome, normalização e nomes ambíguos;
- efeito isolado de cada um dos quatro atributos;
- validação do artigo e consumo de inventário;
- devolução de item em falha de persistência;
- respeito à guarda e aos limites de atributos;
- cooldowns independentes;
- descanso em curso, conclusão e atraso do scheduler;
- remédio direccionado por nome e compensação da cobrança;
- operações atómicas do repositório.

Validação desta branch: regressão combinada 217/217; integração MongoDB standalone 6/6 e replica-set 6/6; `npm run check` examinou 875 ficheiros sem falhas.
