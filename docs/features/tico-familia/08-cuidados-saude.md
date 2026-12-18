# Tico Família — Fase 8: cuidados e saúde

**Estado:** serviços de domínio implementados e cobertos por testes; integração das respostas WhatsApp e dos comandos públicos permanece na Fase 9.
**Compatibilidade:** regras e valores do sistema actual preservados, com concorrência e persistência reforçadas.

## 1. Componentes

- \`src/services/familia/cuidados.service.js\`: coordena o cuidado dos filhos de um responsável, guarda, catch-up e cooldown.
- \`src/services/familia/saude.service.js\`: cura o primeiro filho doente encontrado, faz cobrança pela carteira central e trata transação/compensação.
- \`src/repositories/familia/filho.repository.js\`: actualização atómica do cuidado e procura de filhos doentes.
- \`src/services/familia/ciclo-vida.service.js\`: fornece actualização de atributos e estado de guarda.
- \`src/services/familia/capacidade.service.js\`: partilha a mesma serialização de operações do núcleo entre nascimento, adoção e remédio.

Nenhum novo handler público foi ligado ao Router nesta fase.

## 2. Cuidado dos filhos

A regra antiga foi preservada:

| Atributo | Recuperação |
|---|---:|
| Felicidade | +20 |
| Fome | +25 |
| Sono | +20 |
| Alegria | +20 |
| Cooldown por filho | 20 horas |

O comando continua a cuidar de todos os filhos do participante que estejam elegíveis; não foi introduzido um parâmetro de selecção de filho. Antes do cuidado, o service aplica o catch-up dos atributos e actualiza a guarda.

- Se o casal estiver junto, a guarda é livre.
- Se estiver separado, só o responsável indicado em \`guardaAtual\` pode cuidar.
- A guarda é comparada com as identidades centrais do remetente, incluindo aliases PN/LID.
- O cooldown é individual por filho através de \`ultimoCuidado\`.

### Concorrência e persistência

O antigo fluxo carregava os documentos e fazia \`.save()\` após os incrementos, permitindo duas chamadas simultâneas passarem pelo mesmo cooldown.

O novo repositório usa uma única operação \`findOneAndUpdate\` com:
- grupo e ID do filho;
- identidade do responsável em \`jidA\` ou \`jidB\`;
- condição de cooldown vencido ou ainda não definido;
- actualização por pipeline MongoDB, com cada atributo limitado a 100;
- gravação de \`ultimoCuidado\` na mesma operação.

As condições de identidade e cooldown ficam em dois ramos separados de \`$and\`, cada um com o seu próprio \`$or\`; assim, um usuário não passa pelo filtro apenas por satisfazer a condição temporal.

Uma falha ao cuidar de um filho não impede a tentativa nos restantes. O resultado do domínio indica cuidado aplicado, guarda de outro responsável, cooldown, indisponibilidade ou falha isolada.

## 3. Remédio e moeda

O legado define \`CUSTO_REMEDIO = 300\` e identifica o custo como Gold no comentário do código. A economia apresentada ao utilizador é, porém, denominada **Prata**:
- o menu principal chama-se “Menu de Prata” e lista os comandos da moeda;
- \`formatarSaldo\` apresenta o valor com a unidade “prata”;
- os comandos da economia usam a API central \`alterarGold\` sobre a carteira local \`CarteiraGrupo\`.

Conclusão usada pelo Tico Família: o remédio custa **300 Pratas** na interface. A implementação persiste o débito pelo campo histórico \`gold\` através do ledger central; não cria uma moeda nem um saldo paralelo. O comentário legado sobre “conta vinculada ao app” não corresponde ao helper actual \`contaVinculada\`, que devolve sempre \`false\`.

### Regras de cura preservadas

- Funciona sem exigir relacionamento activo.
- Procura o primeiro filho doente associado a um dos responsáveis, sem introduzir um novo argumento de selecção.
- Cura para felicidade, fome, sono e alegria em 60.
- Define \`doente = false\`.
- Recomeça \`ultimaAtualizacaoAtributos\` no instante da cura, para que o catch-up futuro não aplique tempo anterior ao remédio sobre os atributos recém-recuperados.

### Cobrança central e consistência

A nova implementação usa \`alterarGold\` da API central, que resolve PN/LID e debita condicionalmente apenas quando há saldo suficiente. Não usa \`CarteiraGrupo.findOneAndUpdate\` directamente nem \`alterarGoldSeguro\`, porque esse helper pode debitar parcialmente e não representa uma compra de custo fixo.

A ordem é:
1. encontrar o filho doente;
2. adquirir a trava do núcleo familiar;
3. recarregar o documento e confirmar que continua doente;
4. actualizar atributos vencidos;
5. iniciar transação MongoDB;
6. debitar exactamente 300 pela API central e guardar o filho na mesma sessão;
7. se a transação for confirmada, devolver a cura concluída.

Quando a topologia MongoDB não suporta transações multi-documento:
- o service faz o débito pela API central;
- guarda o filho;
- se o save falhar, tenta estornar os 300 pela mesma API;
- se o estorno também falhar, devolve erro crítico \`MEDICINE_REFUND_FAILED\` e regista o problema para conferência administrativa.

Erros de transação não relacionados com suporte da topologia são propagados; o service não converte indiscriminadamente qualquer falha de MongoDB num fallback sem transação.

A trava partilhada por núcleo impede duas compras simultâneas no processo proprietário de cobrarem pelo mesmo filho. A garantia não cobre escritores externos independentes; eles teriam de usar uma reserva persistente comum se forem introduzidos.

## 4. Testes

A bateria específica desta fase cobre:
- recuperação dos quatro atributos e cooldown de 20 horas;
- guarda do outro responsável;
- cooldown concorrente detectado na actualização atómica;
- ausência de consulta ampla quando o remetente não pode ser identificado;
- falha num filho sem interromper o restante lote;
- filtro Mongo separado entre identidade do responsável e janela de cooldown;
- cura com custo de 300 Pratas, usando o ledger central e sessão Mongo;
- saldo insuficiente sem alteração do filho;
- fallback standalone com estorno quando o save falha;
- falha crítica de estorno identificável;
- erro de rede/transação não relacionado sem fallback perigoso;
- duas compras simultâneas sem cobrança duplicada;
- reinício do marcador de decaimento no instante da cura;
- erro de save dentro de transação replica-set sem estorno externo.

Última bateria específica de repositório, cuidados e saúde: **27/27 aprovados**.

## 5. Integração pendente

- Criar as mensagens finais de \`!cuidarfilho\` e \`!remediofil\` com os formatadores de saldo/status já existentes.
- Ligar os handlers ao Router no cutover único da Fase 9.
- Executar integração com MongoDB controlado, incluindo uma instância replica-set e, se disponível no ambiente, um MongoDB standalone para o fallback compensatório.
- Não reiniciar ou substituir o handler público até todos os comandos e dependências estarem prontos.
