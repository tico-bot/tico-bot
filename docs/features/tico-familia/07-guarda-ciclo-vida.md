# Tico Família — Fase 7: guarda e ciclo de vida

**Estado:** ciclo de vida integrado ao Runtime e validado na Fase 10.
**Compatibilidade:** mantém o comportamento funcional do sistema actual e acrescenta recuperação de atributos durante períodos offline.

## 1. Componentes

- src/services/familia/ciclo-vida.service.js: guarda, actualização dos atributos, catch-up e encerramento de vínculos reais adoptivos por saída do grupo.
- src/services/familia/familia.service.js: verifica o relacionamento activo dos dois responsáveis através do serviço central de relacionamentos.
- src/services/familia/estado-filho.js: aplica decaimento em um ou vários blocos.
- src/repositories/familia/filho.repository.js: lista documentos para o ciclo de vida e remove vínculos adoptivos da pessoa com escopo de grupo.
- src/services/tico-scheduler/: scheduler central utilizado pelo adapter; não foi criado timer próprio.

## 2. Guarda partilhada

A regra actual foi preservada:

| Situação do casal | Guarda |
|---|---|
| Relacionamento activo entre os dois responsáveis | Livre (null); qualquer um pode cuidar |
| Sem relacionamento activo | Guarda definida no responsável A e alterna para B a cada 24 horas |
| Reconciliados | A guarda volta para null |
| Guarda persistida como PN ou LID equivalente | É reconhecida pela API central de identidade |

A data da alternância fica em ultimaTroca. A alternância é feita por tempo decorrido de 24 horas, não por mudança do dia do calendário. Se o documento antigo não tem uma guarda válida, a regra inicializa em A e começa o período nesse instante.

O estado de relacionamento é consultado através de FamiliaService.verificarCasalAtivo, que recebe o Map actual do subsistema central. Não existe um segundo registo de casais no Tico Família.

A saída de um responsável do grupo encerra o relacionamento pelo fluxo central actual; enquanto o par não estiver novamente activo, a guarda permanece no modelo de alternância entre os dois responsáveis registados. A atribuição de uma guarda permanente a um único responsável por saída prolongada não foi introduzida, pois não existe essa regra no legado.

## 3. Decaimento recuperável após períodos offline

O schema de Filho recebeu um único campo nullable:

ultimaAtualizacaoAtributos: Date | null

Esse campo é uma base de tempo persistida, não um novo conjunto de atributos.

Cada bloco completo de trinta minutos aplica:
- felicidade: −10;
- fome: −15;
- sono: −10;
- alegria: −10.

A intensidade por bloco foi mantida; como o bloco passou de seis horas para trinta minutos, os atributos decaem doze vezes mais rápido.

Todos os valores ficam limitados entre 0 e 100. Quando felicidade chega a 0, o filho passa a doente: true. A doença não é removida automaticamente pelo ciclo de decaimento.

### Documentos antigos: migração segura

Documentos anteriores não têm o campo. Na primeira execução, o serviço grava ultimaAtualizacaoAtributos = agora sem aplicar decaimento retroactivo. Isso evita impor perdas arbitrárias pelo tempo anterior à implantação.

A partir desse marco, o serviço calcula:
blocos = floor((agora - ultimaAtualizacaoAtributos) / 30 minutos)

Se houver vários blocos vencidos, todos são aplicados numa única passagem e o marcador avança apenas pelo número exacto de blocos. O resto do intervalo permanece acumulado para o ciclo seguinte.

Filhos novos, biológicos ou adoptivos, já nascem com o marcador definido no instante de criação. Assim, o primeiro decaimento acontece trinta minutos depois do nascimento/adoção, e não trinta minutos depois da primeira execução do scheduler.

### Limitação consciente

Esta alteração adiciona um campo compatível ao schema. Não exige uma migração destrutiva ou preenchimento retroactivo: documentos antigos continuam válidos com null, e são inicializados de forma lazy, filho a filho. Nenhum documento real foi alterado durante esta implementação.

## 4. Scheduler central

CicloVidaService.iniciarAgendador() regista o job:
- nome estável: familia-life-cycle-attributes;
- intervalo: trinta minutos;
- execução inicial para sincronizar documentos legados sem marcador;
- preventOverlap: true;
- unref: true;
- tratamento de erro através do logger existente.

O service não usa setInterval directamente. O Runtime activa o job pelo scheduler central quando a conexão fica pronta, com uma única instância mesmo após reconexões.

O processamento percorre os documentos um a um, regista falhas por filho e continua para os restantes. Devolve um resumo com examinados, actualizados, inicializados, blocos aplicados, doentes e falhas.

## 5. Saída de pessoa real adoptada

O Runtime antigo encerra o vínculo activo de uma pessoa adoptada quando ela sai do grupo. O Tico Família prepara o mesmo comportamento em tratarSaidaPessoaAdotada({ idGrupo, identidades }):

- recebe aliases já expandidos pelo Tico Identity;
- normaliza e exige identidades válidas;
- remove apenas documentos adotado: true com adotadoUsuarioId correspondente;
- restringe por idGrupo;
- devolve os filhos removidos para que o listener possa avisar o grupo.

Os documentos biológicos, outros grupos e filhos adoptivos sem correspondência permanecem. O documento da solicitação em AdocaoSolicitacao continua como aceita, preservando o histórico da decisão, ainda que o vínculo activo de grupo seja encerrado.

O novo service não adiciona um listener; a ligação ao único listener group-participants.update existente fica para a Fase 9.

## 6. Idade

A idade continua a vir do virtual existente Filho.idade: três dias reais equivalem a um ano Tico. A escala é centralizada em `REGRAS_FAMILIA.DIAS_REAIS_POR_ANO`, compartilhada pelo modelo e pelos cálculos do Bolsa Tico. O ciclo de vida não mantém outro cálculo paralelo e não altera `nascidoEm`.

## 7. Testes

A bateria inclui:
- documento antigo sem marcador: inicialização sem perdas retroactivas;
- bloco único e múltiplos blocos offline;
- clamp de atributos e transição para doente;
- ausência de decaimento antes de trinta minutos;
- relógio recuado;
- ciclo com vários documentos e falha isolada;
- casal junto, separado e reconciliado;
- início da guarda em A e alternância após 24 horas;
- identidade da guarda reconhecida por PN/LID;
- utilização do Tico Scheduler central, sem timer paralelo;
- saída de pessoa real adoptada com escopo de grupo e identidade;
- ausência de remoção ampla quando não existe identidade.

A validação final do domínio, handlers, repositórios e Runtime passou **185/185 testes**. A integração MongoDB passou **5/5 em standalone** e **5/5 em replica set**, incluindo transação real da carteira e do filho.

## 8. Integração concluída

- O agendador é activado pelo Tico Runtime através do scheduler central, sem timer paralelo.
- O listener único delega a saída de pessoa adoptada ao CicloVidaService.
- Os handlers de cuidado e saúde foram integrados na fachada Tico Família.
- O ciclo e a saúde foram validados em MongoDB standalone e replica set controlados; nenhuma migração em documentos reais foi executada.
