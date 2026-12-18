# Tico Família — Fase 4: identidade e núcleo familiar

**Estado:** concluída; núcleo familiar inicial implementado, adaptador de grupo integrado por contrato e coberto por testes.
**Serviço:** `src/services/familia/familia.service.js`.
**Compatibilidade:** comportamento de consulta comparado com o `!familia` antigo, sem substituir o handler ainda.

## 1. Identidade

O Tico Família não possui uma implementação própria de PN/LID. O adapter `src/services/familia/identidade.js` delega para Tico Identity:

- Normalização de JIDs.
- Obtenção do remetente da mensagem e identidades alternativas.
- Expansão de aliases PN/LID confirmados.
- Comparação de conjuntos de identidade já resolvidos.

Quando o mapeamento central falha temporariamente, o adapter conserva a identidade normalizada inicial; não inventa alias nem interpreta os dígitos de um LID como número telefónico.

## 2. Composição do núcleo

`FamiliaService.obterVisaoDoParticipante()` reúne, para um grupo:

1. Identidades do participante.
2. Relacionamento actual por meio de `findRelByJid`, injectado pelo ponto de composição do subsistema de relacionamentos.
3. Filhos associados ao participante enquanto responsável.
4. Filhos do casal actual.
5. Registos em que o participante é a pessoa real adoptada.
6. Irmãos e restantes filhos do mesmo par adoptivo.
7. Núcleos distintos, com marcadores de relacionamento actual, família adoptiva e existência de filhos.

Os resultados são deduplicados por `_id`. O serviço não envia mensagens, resolve menções nem decide nomes de apresentação.

## 3. Equivalência PN/LID nos núcleos

A primeira versão agrupava os núcleos pela string dos dois JIDs gravados nos documentos. Isso podia separar a mesma família se um documento tivesse PN e outro LID para o mesmo responsável.

A implementação foi reforçada:

- Expande cada responsável com a API central de identidade.
- Normaliza e ordena o conjunto de aliases para gerar uma chave estável.
- Mantém os JIDs originais do documento na representação do núcleo.
- Usa todos os aliases na pesquisa de irmãos.
- Guarda a resolução em cache local por operação, evitando repetir a mesma resolução durante uma composição.
- Não aceita par cujos dois lados se sobreponham na identidade resolvida.

A cache é local à operação; não mantém mapeamentos PN/LID indefinidamente e, portanto, não se torna uma segunda fonte de identidade persistente.

## 4. Correspondência com o comportamento anterior

A leitura de `handleFamilia` confirmou que o comando actual:

- Apresenta o casal actual, filhos dos responsáveis em relações anteriores e famílias adoptivas do participante.
- Reúne irmãos consultando o par de responsáveis da adoção.
- Evita duplicar os mesmos documentos ao combinar resultados.
- Monta menções usando metadata do grupo; se o adotado real já não participa, não o menciona como membro presente.
- Mostra o estado de doença e a origem biológica/adoptiva dos filhos.

O novo serviço cobre a composição dos dados. O adaptador `src/handlers/familia/grupo.js` já carrega uma vez a metadata actual e resolve menções com aliases PN/LID, deixando apenas a construção das mensagens e a resolução de nomes para os handlers da Fase 9. O evento actual de saída do grupo ainda remove o documento adoptivo real; a nova implementação de eventos não deve criar um listener concorrente.

## 5. Dependências e fronteiras

- O service recebe `FilhoRepository`, identidade e lookup de relacionamentos por injecção.
- A visão exige o estado de relacionamentos do grupo; se a dependência estiver ausente, a operação falha explicitamente em vez de ocultar um casal activo.
- O service não importa `src/handlers/diversao/filhos.js`.
- O service não importa `src/handlers/relacionamento/index.js`.
- A montagem futura do handler poderá adaptar a API de relacionamentos existente e injectar `findRelByJid`; eventual extracção de uma API de domínio autónoma será feita de forma mínima se os importadores justificarem.
- Metadata, menções e envio de mensagens serão ligados aos helpers existentes do Tico, não reimplementados.

## 6. Testes desta fase

Os testes cobrem:
- Relacionamento actual e filhos do casal.
- Filhos de relações anteriores quando não existe casal activo.
- Pessoa adoptada, pais e irmãos.
- Deduplicação de documentos por ID.
- Núcleos com PN/LID equivalentes.
- Uma única pesquisa de irmãos por núcleo equivalente.
- Rejeição de relação quando os dois lados representam a mesma identidade.
- Validação de grupo e ausência de consultas quando não há identidade.

Bateria de regressão actual: **50/50 aprovados**, incluindo testes antigos de `!familia` e adoção, adaptador de metadata e teste integrado de composição + menções.

## 7. Encerramento da Fase 4

- Contrato de visão familiar formalizado e testado.
- Núcleos deduplicados por identidade PN/LID equivalente.
- Relacionamento actual obtido por dependência injectada e estado do grupo obrigatório.
- Metadata carregada através do Tico Group Cache.
- Menções resolvidas apenas para participantes confirmados e aliases ambíguos rejeitados.
- Teste integrado cobre a composição familiar e a resolução das menções PN/LID.
- Regressões antigas de `!familia` e adoção continuam aprovadas.

A Fase 4 está concluída no limite do seu escopo de domínio. A ligação do serviço aos comandos, a formatação completa das mensagens e os eventos de entrada/saída pertencem às fases de integração e ciclo de vida. O Router e o handler legado continuam inalterados.
