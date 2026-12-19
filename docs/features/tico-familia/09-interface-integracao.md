# Tico Família — interface, comandos e integração

**Estado:** cuidados individuais por nome, loja familiar, inventário separado e Router integrados e validados nesta branch.
**Princípio:** um único handler activo por comando, um scheduler central para o ciclo familiar e um único listener de eventos de participantes.

## 1. Comandos públicos

| Comando | Handler / função |
|---|---|
| `!tentarfilho` | `handleTentarFilho` |
| `!adotarfilho` | `handleAdotarFilho` |
| `!filho` | `handleVerFilho` |
| `!familia` | `handleFamilia` |
| `!alimentarfilho <nome>` | `handleAlimentarFilho` |
| `!dormirfilho <nome>` | `handleDormirFilho` |
| `!carinhofilho <nome>` | `handleCarinhoFilho` |
| `!brincarfilho <nome> <brinquedo>` | `handleBrincarFilho` |
| `!remediofil <nome>` | `handleRemedioFilho` |
| `!renomearfilho "nome actual" | novo nome` | `handleRenomearFilho` |
| `!lojafamilia` | `handleLojaFamilia` |

O antigo `!cuidarfilho` foi retirado do Router, da fachada de handlers e dos menus. Não existe operação de cuidado em lote. Quando `!familia` identifica uma criança doente, apresenta junto dela `!remediofil "nome"` e o custo de 300 Pratas; cada execução trata apenas uma criança.

## 2. Selecção por nome

Todas as operações direccionadas a uma criança usam o seu nome, nunca uma posição numérica da lista.

- A normalização ignora acentos, diferenças entre maiúsculas/minúsculas e espaços repetidos.
- Nomes duplicados são apresentados com complemento de origem, sexo, data e código curto. O nome completo mostrado pode ser copiado para a acção; não há selecção por índice.
- O handler nunca escolhe a criança aleatoriamente nem assume o primeiro resultado; a selecção aleatória aplica-se apenas ao alimento usado por `!alimentarfilho`.
- A renomeação usa o nome actual à esquerda de `|` e o novo nome à direita.
- O novo nome é validado e não pode duplicar o nome de outro filho sob o mesmo responsável no grupo.
- Com nomes compostos, use aspas.

Exemplos:
```text
!alimentarfilho "Maria Clara"
!dormirfilho "Maria Clara"
!carinhofilho "Maria Clara"
!brincarfilho "Maria Clara" blocos
!remediofil "Maria Clara"
!renomearfilho "Maria Clara" | Mariana
```

O selector central está em `src/services/familia/nome-filho.js` e é reutilizado pelos serviços de cuidados e saúde e pelo handler de renomeação.

## 3. Cuidados e atributos

| Acção | Atributo | Regra |
|---|---|---|
| Alimentar | Fome | O sistema escolhe aleatoriamente um alimento disponível no inventário familiar; recuperação conforme o produto; cooldown de 30 minutos. |
| Dormir | Sono | Inicia duas horas de descanso; +40 ao terminar; cooldown de 4 horas entre inícios. |
| Carinho | Felicidade | +20; cooldown de 30 minutos. |
| Brincar | Alegria | Um brinquedo infantil, recupera conforme o produto; cooldown de 30 minutos. |

A recuperação é limitada a 100. Um atributo cheio não consome artigo nem inicia uma acção. A guarda actual é verificada antes da acção. Quando os responsáveis estão separados, só quem detém a guarda pode cuidar da criança.

### Descanso persistido

O descanso é registado no documento Filho. O Tico Scheduler central conclui o período quando a hora final chega, mesmo depois de reinício/offline. Os ciclos de decaimento de sono dentro do descanso são suspensos. Se o processamento ocorrer depois do fim previsto, apenas as perdas posteriores ao descanso são descontadas antes da recuperação. A actualização atómica impede que a recuperação seja aplicada duas vezes.

## 4. Loja e inventário familiar

A categoria `!lojafamilia` foi adicionada à loja central, tanto na listagem textual como na lista interactiva Native Flow. A compra continua a usar `!buy <item>`, `comprarComGold`, a carteira central, os impostos e os mecanismos transaccionais/compensatórios já existentes.

| Produto | Preço | Efeito |
|---|---:|---:|
| Papinha (`papinha`) | 35 Pratas | +30 fome |
| Leite infantil (`leiteinfantil`) | 25 Pratas | +20 fome |
| Frutas (`frutas`) | 30 Pratas | +25 fome |
| Sopa (`sopa`) | 45 Pratas | +35 fome |
| Refeição completa (`refeicao`) | 65 Pratas | +45 fome |
| Blocos (`blocos`) | 40 Pratas | +20 alegria |
| Bola infantil (`bolainfantil`) | 30 Pratas | +15 alegria |
| Boneca (`boneca`) | 65 Pratas | +20 alegria |
| Pelúcia infantil (`peluciafamilia`) | 55 Pratas | +15 alegria |
| Livro ilustrado (`livroinfantil`) | 45 Pratas | +10 alegria |

O inventário familiar é persistido em `CarteiraGrupo.itensFamilia`, por utilizador e grupo. É separado de:
- `Usuario.inventory` (inventário geral);
- `CarteiraGrupo.itensPets` (inventário dos Pets).

A compra utiliza `comprarComGold` com o model `CarteiraGrupo`. A venda também reconhece o tipo de item e a sua localização. `!inventario` apresenta os artigos familiares sob categorias próprias. O consumo do alimento/brinquedo usa actualização condicional; em falha posterior ao consumo, tenta devolver a unidade. Uma falha na compensação é tratada como crítica para conferência administrativa.

## 5. Router e fachada

- `src/handlers/familia/index.js` compõe os serviços e expõe os quatro handlers individuais.
- `src/handlers/diversao/index.js` publica os handlers familiares e `handleLojaFamilia`.
- `src/router.js` encaminha cada comando e passa a mensagem/caption aos handlers de cuidado e remédio.
- `src/handlers/familia/consultas.js` apresenta crianças sem índices e direcciona renomeação por nome.
- `src/handlers/menus/casal.js` apresenta os comandos individuais e a loja familiar.
- `src/services/tico-group-access-policy.js` inclui `lojafamilia` como comando auxiliar para a categoria de loja no acesso gratuito.

Não há handler paralelo nem lógica de compra duplicada.

## 6. Modelos e repositórios

- `Filho`: timestamps independentes para alimentação, descanso, carinho e brincadeira, além de `descansoAte`.
- `CarteiraGrupo`: Map `itensFamilia` separado de `itensPets`.
- `FilhoRepository`: operações atómicas para incremento de atributo, início/conclusão de descanso e consumo/devolução de item familiar.
- `CuidadosService`: guarda, selector por nome, cooldowns e orquestração das quatro acções.
- `SaudeService`: selector por nome e compra de remédio pela carteira central.
- `CicloVidaService`: catch-up, pausa da deterioração do sono durante descanso e integração com o scheduler único.

A nova estrutura não cria colecções adicionais nem substitui identidade, carteira, mensagens, scheduler ou listener central do Tico.

## 7. Testes

A cobertura actualizada inclui:
- selecção por nome, normalização e nomes duplicados;
- cada cuidado actualizando apenas o seu atributo;
- artigos obrigatórios e inventário separado;
- compensação se a gravação do filho falhar;
- guarda e cooldown por filho;
- descanso em andamento, conclusão e execução atrasada do ciclo;
- remédio seleccionado por nome;
- actualizações atómicas do repositório;
- Router, fachada e menu.

Validação desta branch: regressão combinada 217/217; MongoDB standalone 6/6 e replica-set 6/6; `npm run check` sem falhas de sintaxe, JSON ou marcadores.

## 8. Estado operacional

- A branch de trabalho é `feature/tico-familia-cuidados-individuais`.
- `main` não foi alterada.
- O processo do bot não foi reiniciado.
- Nenhum deploy foi feito.
- Nenhuma migração de documentos reais foi executada.
