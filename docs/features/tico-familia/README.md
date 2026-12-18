# Tico Família

**Estado geral:** Tico Família substituiu o handler antigo; arquivo legado removido após migração dos testes e auditoria de referências.
**Data do registo:** 18 de dezembro de 2026.

O Tico Família é a reconstrução modular do subsistema de filhos, adoção, família, guarda, cuidados, saúde e ciclo de vida do Tico Bot. O plano oficial de dez fases é mantido; estes documentos detalham a sua execução e não substituem o planejamento original.

## Estado das fases

| Fase | Escopo | Estado |
|---|---|---|
| 1 | Auditoria e especificação | **Concluída** |
| 2 | Arquitetura e contratos | **Concluída** |
| 3 | Fundação de dados | **Concluída** |
| 4 | Identidades e núcleo familiar | **Concluída** |
| 5 | Nascimento biológico | **Concluída — serviço de domínio** |
| 6 | Sistema de adoção | **Concluída — serviços de domínio** |
| 7 | Guarda e ciclo de vida | **Concluída — serviços de domínio** |
| 8 | Cuidados e saúde | **Concluída — serviços de domínio** |
| 9 | Interface e integrações | **Cutover aplicado — validação funcional aprovada** |
| 10 | Testes, migração e validação final | **Concluída — 185/185 regressões; MongoDB standalone 5/5 e replica-set 5/5; verificações estáticas aprovadas** |

## Documentação

- [01 — Especificação funcional e auditoria](./01-especificacao-funcional.md)
- [02 — Arquitetura e contratos](./02-arquitetura-contratos.md)
- [03 — Fundação de dados](./03-fundacao-de-dados.md)
- [04 — Identidade e núcleo familiar](./04-identidade-nucleo.md)
- [05 — Nascimento biológico](./05-nascimento-biologico.md)
- [06 — Sistema de adoção](./06-adocao.md)
- [07 — Guarda e ciclo de vida](./07-guarda-ciclo-vida.md)
- [08 — Cuidados e saúde](./08-cuidados-saude.md)
- [09 — Interface e integração](./09-interface-integracao.md)

## Base de implementação já criada

- `src/services/familia/config.js`
- `src/services/familia/identidade.js`
- `src/services/familia/estado-filho.js`
- `src/services/familia/index.js`
- `src/services/familia/familia.service.js` (núcleos agrupados por identidade PN/LID equivalente)
- `src/services/familia/capacidade.service.js` (serialização de operações por núcleo)
- `src/services/familia/nascimento.service.js` (serviço de nascimento biológico)
- `src/services/familia/adocao.dados.js`
- `src/services/familia/adocao.contexto.js`
- `src/services/familia/adocao.pedidos.js`
- `src/services/familia/adocao.operacoes.js`
- `src/services/familia/adocao.service.js`
- `src/services/familia/ciclo-vida.service.js` (guarda, catch-up, saída adoptiva e scheduler)
- `src/services/familia/cuidados.service.js` (cuidado múltiplo com cooldown atómico)
- `src/services/familia/saude.service.js` (remédio com carteira central, transação e compensação)
- `src/services/familia/filho.service.js` (renomeação validada)
- `src/handlers/familia/grupo.js` (metadata actual e menções restritas a membros confirmados no grupo)
- `src/handlers/familia/mensagens/filho.js`
- `src/handlers/familia/contexto.js`
- `src/handlers/familia/nascimento.js`
- `src/handlers/familia/adocao.js`
- `src/handlers/familia/consultas.js`
- `src/handlers/familia/cuidados.js`
- `src/handlers/familia/index.js` (fachada única dos sete comandos)
- `src/repositories/familia/filtros.js`
- `src/repositories/familia/filho.repository.js` (cuidado atómico e consultas familiares)
- `src/repositories/familia/adocao.repository.js`
- `src/repositories/familia/usuario.repository.js` (reserva atómica do cooldown)
- `src/repositories/familia/index.js`
- `tests/services/familia/core.test.js`
- `tests/services/familia/familia.service.test.js` (inclui aliases PN/LID, deduplicação de núcleos e conflito de identidade)
- `tests/services/familia/capacidade.service.test.js`
- `tests/services/familia/nascimento.service.test.js`
- `tests/services/familia/nascimento.effects.test.js`
- `tests/services/familia/nascimento.concorrencia.test.js`
- `tests/services/familia/nascimento.fixtures.js`
- `tests/services/familia/adocao.dados.test.js`
- `tests/services/familia/adocao.pedidos.test.js`
- `tests/services/familia/adocao.consentimento.test.js`
- `tests/services/familia/adocao.concorrencia.test.js`
- `tests/services/familia/adocao.fixtures.js`
- `tests/services/familia/adocao.service.criacao-consentimento.test.js`
- `tests/services/familia/adocao.service.transicoes.test.js`
- `tests/services/familia/ciclo-vida.service.test.js`
- `tests/services/familia/ciclo-vida.saida.test.js`
- `tests/services/familia/familia.guarda.test.js`
- `tests/services/familia/cuidados.service.test.js`
- `tests/services/familia/saude.service.test.js` (transação, fallback, estorno e concorrência)
- `tests/services/familia/filho.service.test.js`
- `tests/repositories/familia/renomear.repository.test.js`
- `tests/handlers/familia/handler.test.js` (fachada e sete comandos)
- `tests/services/tico-runtime-events.test.js` (delegação da saída adoptiva)
- `tests/repositories/familia/usuario.repository.test.js`
- `tests/repositories/familia/cuidado.repository.test.js`
- `tests/handlers/familia/grupo.test.js` (metadata actual, LID, não-membros e aliases ambíguos)
- `tests/handlers/familia/familia.integration.test.js` (composição familiar + menções PN/LID)
- `docs/features/tico-familia/04-identidade-nucleo.md`
- `tests/repositories/familia/repositories.test.js`
- `tests/integration/tico-familia/mongodb.integration.test.js` (persistência real, índices, concorrência e transação/compensação)

Os serviços de domínio, handlers públicos, scheduler e listener único de participantes foram ligados na Fase 9. O Router manteve os seus ramos e assinaturas; o aggregate diversao passou a expor a nova fachada. A Fase 10 concluiu a validação funcional e MongoDB, migrou os testes que dependiam de helpers privados antigos, auditou as referências e removeu o handler legado. Não foi necessária migração de documentos reais.

## Diretrizes inegociáveis

1. Reutilizar APIs centrais do Tico antes de escrever funções novas.
2. Não duplicar resolução de identidade, relacionamentos, carteira, mensagens, tempo ou scheduler.
3. A implementação antiga foi mantida até que a substituição e as regressões fossem validadas.
4. Após auditar imports, eventos, scheduler, rotas e testes, o handler exclusivo antigo `src/handlers/diversao/filhos.js` foi removido. Os testes restantes passaram a cobrir os módulos novos.
5. A retirada do handler não inclui os modelos, colecções, índices e registos que o Tico Família reutiliza; esses dados permanecem preservados.
6. Não criar outra base/colecção para duplicar famílias.
7. Não alterar regras de balanceamento sem decisão explícita e testes.
8. Não criar ficheiros/camadas artificiais; cada módulo precisa de responsabilidade real.
9. Preservar alterações locais preexistentes; não fazer reset, limpeza ampla ou formatação global.
10. Não reiniciar, publicar ou implantar o bot sem autorização explícita.

## Limites operacionais conhecidos

- A trava de capacidade de nascimento/adoção é serialização em memória por processo. É suficiente enquanto um único processo Tico Runtime for o escritor destas operações; se surgirem escritores independentes ou múltiplas instâncias, será necessária uma reserva distribuída e persistente.
- A validação de integração cobre MongoDB standalone e replica-set local. Nenhuma migração foi executada sobre documentos reais porque o novo campo `ultimaAtualizacaoAtributos` aceita `null` e faz inicialização preguiçosa sem penalização retroactiva.

## Integração MongoDB isolada

A suíte `tests/integration/tico-familia/mongodb.integration.test.js` só aceita `mongodb://127.0.0.1:27018/tico_familia_it_<sufixo>`, sem credenciais, query string ou fragmento. Ela elimina e recria apenas esse banco de teste; nunca use URI de produção.

Standalone (PowerShell): iniciar `mongod` com `--dbpath` exclusivo, `--port 27018` e `--bind_ip 127.0.0.1`; depois definir `TICO_FAMILIA_TEST_MONGO_URI=mongodb://127.0.0.1:27018/tico_familia_it_standalone` e `TICO_FAMILIA_TEST_EXPECT_TRANSACTIONS=forbidden`, e executar `npm run test:familia:integration`.

Replica set: iniciar outra instância `mongod` com diretório de dados separado, `--port 27018`, `--bind_ip 127.0.0.1` e `--replSet ticoFamiliaIT`; definir a URI para o banco `tico_familia_it_replica`, definir `TICO_FAMILIA_TEST_EXPECT_TRANSACTIONS=required` e executar o mesmo comando. A suíte inicializa e aguarda o primário quando necessário.

A validação é exclusivamente local e temporária. O bot em execução e o serviço MongoDB existente não devem ser interrompidos nem reutilizados.

## Última validação

- Bateria de domínio, handlers, repositórios e Runtime após a remoção do legado: **185/185 aprovados**, sem falhas.
- Integração MongoDB standalone: **5/5 aprovados** (índices, cuidado atómico, adoção CAS, cooldown e remédio com compensação).
- Integração MongoDB replica-set: **5/5 aprovados**, incluindo transação real entre carteira e documento Filho.
- `npm run check`: **874 arquivos examinados** (827 JavaScript e 8 JSON), sem falhas de sintaxe, JSON ou marcadores.
- `node --check`: **59 arquivos** de implementação e testes aprovados.
- `git diff --check`: aprovado; avisos somente de conversão LF/CRLF, sem erros de whitespace.
- **57 módulos e testes** novos/reorganizados ficam abaixo de 400 linhas; o maior tem **391 linhas**.
- Nenhuma referência de importação activa ao caminho antigo ou ao alias `initFilhosScheduler` foi encontrada.
- Não houve teste com MongoDB de produção nem migração de documentos reais; o serviço MongoDB usual e o processo do bot ficaram intocados.

## Estado operacional

- Handler legado: `src/handlers/diversao/filhos.js` removido depois da validação; nenhum alias de scheduler legado ficou activo.
- Router: ramos e assinaturas preservados; aggregate diversao encaminha para a nova fachada Tico Família.
- Runtime: scheduler central e listener único integrados; processo não reiniciado.
- Schema: acrescentado o campo nullable `ultimaAtualizacaoAtributos` no model Filho; nenhum documento real foi migrado ou escrito.
- Colecções e índices existentes: preservados.
- Migração de dados: não executada.
- Bot: não reiniciado.
- Commit/push/deploy: não executados.
