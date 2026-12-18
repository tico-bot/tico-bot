# Tico Família — Fase 6: sistema de adoção

**Estado:** serviços de domínio implementados e testados; integração dos comandos públicos permanece na Fase 9.
**Sistema antigo:** continua activo e inalterado até ao cutover.

## 1. Componentes

- src/services/familia/adocao.dados.js: geração/validação de dados, selecção de convites e construção do documento Filho.
- src/services/familia/adocao.contexto.js: identificação de casal, papéis do solicitante/convidado e aliases PN/LID.
- src/services/familia/adocao.pedidos.js: criação, cancelamento e recusa de solicitações.
- src/services/familia/adocao.operacoes.js: transições, conclusão idempotente, recuperação e licença parental.
- src/services/familia/adocao.service.js: orquestração da aprovação do parceiro e do consentimento da pessoa adoptada.
- Os repositórios de adoção e filho centralizam persistência e consultas restritas ao grupo.

Cada módulo tem uma responsabilidade específica e utiliza os modelos já existentes.

## 2. Máquina de estados

Pendente → Processando → Aceita

Para adoção de pessoa real, o estado Processando pode aguardar consentimento individual antes de chegar a Aceita. Recusada, Cancelada e Expirada são estados terminais alternativos.

O estado Processando usa processamentoEm e um intervalo de recuperação para permitir retomar operações interrompidas. Antes de criar outro documento, o serviço procura um Filho já associado ao mesmo adocaoSolicitacaoId. Assim, uma criação que foi persistida antes de uma falha de confirmação pode ser reconciliada sem duplicação.

## 3. Regras preservadas

- Prazo de 15 minutos.
- Um pedido activo por casal e grupo.
- O solicitante pode cancelar nas fases permitidas.
- O responsável convidado é o único que pode aceitar ou recusar o pedido do casal.
- A adoção de pessoa real exige membro actual do grupo, diferente dos dois responsáveis.
- Pessoa real adoptada dá consentimento adicional depois da aprovação do casal.
- A pessoa adoptada pode escolher um convite por número quando tem vários.
- Nomes fictícios respeitam o máximo de 20 caracteres e preservam a normalização legada.
- Uma pessoa real não pode ser vinculada a mais de uma família adoptiva por grupo.
- O limite de três filhos é compartilhado com o nascimento biológico.
- Licença parental é executada depois da criação e fora da trava de capacidade; falha secundária não desfaz a adoção.

## 4. Identidade e duplicidade PN/LID

O contexto expande ambos os responsáveis pelo Tico Identity antes de gerar a chave canónica do casal. O repositório procura solicitações activas por:
- chave canónica;
- par de responsáveis na ordem original;
- par na ordem inversa.

Isto permite encontrar pedidos antigos mesmo que tenham sido gravados com outro alias PN/LID. A expansão de aliases não é reimplementada no repositório.

## 5. Segurança e idempotência

- Aprovação e consentimento usam transições condicionais de estado.
- Grupo, ID e estado esperado integram o filtro de atualização.
- A allowlist do repositório limita os campos que podem mudar numa transição.
- A criação usa os índices únicos existentes e trata conflitos E11000.
- O Filho criado é procurado pelo ID do pedido antes de qualquer nova criação.
- O estado só passa a aceite depois de o documento Filho estar confirmado.
- A licença parental usa a integração actual do Modo República, idempotente por filho e trabalhador.

## 6. Capacidade e concorrência

O serviço de adoção usa exactamente a mesma trava por núcleo do nascimento. A capacidade é contada dentro da operação serializada. A trava é local ao processo Node e protege o caminho de comandos do Tico Runtime, que mantém uma instância proprietária do socket. Escritores independentes ainda exigiriam uma reserva persistente comum no MongoDB.

Foram testadas duas corridas:
1. nascimento e adoção do mesmo casal quando já existem dois filhos: apenas um pode criar o terceiro;
2. duas famílias tentam adoptar a mesma pessoa real: apenas uma conclui; a outra é cancelada depois de verificar que a pessoa já pertence a uma família.

## 7. Presença no grupo

- Os dois responsáveis precisam constar na metadata actual para criar o pedido e aprovar.
- A pessoa adoptada precisa continuar no grupo quando dá o consentimento.
- Se um responsável sair enquanto o pedido aguarda consentimento individual, o pedido é cancelado por regra.
- Convites expirados são marcados como Expirada mesmo se estavam à espera do membro marcado.

## 8. Testes

A bateria direccionada inclui testes de geração e validação de nomes, criação de pedidos, aprovação, cancelamento, recusa, consentimento individual, selecção numérica de convites, expiração, pessoa já adoptada, recuperação de criação interrompida, licença parental, concorrência e regressões antigas dos handlers de família/adoção.

Última bateria completa do domínio: **151/151 aprovados**. Inclui as regressões antigas, services, repositories e handlers auxiliares. Avisos Mongoose validateSync() existentes foram emitidos, mas não houve falhas.

## 9. Integração ainda pendente

A Fase 6 está concluída no domínio. A ligação dos comandos de adoção aos handlers e Router será feita com os demais handlers na Fase 9, num único cutover para evitar dois sistemas a responder ao mesmo comando.
