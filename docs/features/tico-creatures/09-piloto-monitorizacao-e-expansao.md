# Tico Creatures — Lote H: Piloto, monitorização e expansão

**Estado:** preparação técnica implementada localmente; piloto real não iniciado.  
**Versão:** 0.1  
**Objectivo:** tornar a activação por grupo verificável, definir os portões de prontidão e impedir a expansão quando existirem incidentes ou limites por aprovar.

## 1. O que o Lote H entrega

- Política central de activação em `src/utils/games/tico-creatures/ativacao.js`.
- As quatro famílias existentes mantêm os nomes das variáveis de ambiente e os wrappers públicos usados pelos handlers.
- Validação de JID de grupo, allowlist, entradas inválidas e duplicados. Configuração inválida falha fechada.
- A política central está aplicada nos handlers e é revalidada dentro dos serviços de exploração/captura, progressão, equipa/técnicas e batalha antes de operações mutáveis.
- Pré-verificação local em `npm run check:creatures-pilot`.
- Checklist de 12 portões e avaliador de indicadores em `src/utils/games/tico-creatures/piloto.js`.
- Testes unitários para activação, prontidão, incidentes críticos e limites operacionais.

O pré-check lê a configuração local (incluindo `.env`, quando existe) e apenas apresenta estados e contagens. Não liga ao MongoDB, não inicia o bot, não envia mensagens e não altera ficheiros de configuração.

## 2. Activação por funcionalidade

| Domínio | Flag | Allowlist |
|---|---|---|
| Exploração e captura | `TICO_CREATURES_EXPLORATION_ENABLED` | `TICO_CREATURES_EXPLORATION_GROUPS` |
| Progressão e treino | `TICO_CREATURES_PROGRESS_ENABLED` | `TICO_CREATURES_PROGRESS_GROUPS` |
| Equipa e técnicas | `TICO_CREATURES_TEAM_ENABLED` | `TICO_CREATURES_TEAM_GROUPS` |
| Batalha PvP | `TICO_CREATURES_BATTLE_ENABLED` | `TICO_CREATURES_BATTLE_GROUPS` |

Regras de segurança:

1. A flag só é considerada ligada quando o valor é exactamente `true`.
2. É obrigatório indicar pelo menos um JID de grupo na allowlist correspondente.
3. Cada JID tem de ter formato de grupo WhatsApp (`@g.us`).
4. A comparação é insensível a maiúsculas/minúsculas.
5. Entradas inválidas ou duplicadas invalidam a configuração dessa funcionalidade e impedem a activação.
6. Uma funcionalidade nunca autoriza um grupo que não conste da sua própria allowlist.

Estados apresentados pelo pré-check: `DESLIGADA`, `BLOQUEADA`, `INVÁLIDA` ou `CONFIGURADA`. “Configurada” significa apenas que a política local permite o grupo listado; não significa que a integração, o banco ou o piloto estejam aprovados.

Executar:

```bash
npm run check:creatures-pilot
```

## 3. Portões de prontidão

O avaliador `avaliarProntidaoPiloto` exige confirmação explícita dos 12 pontos seguintes:

1. Regras, espécies e fórmulas aprovadas para o ciclo piloto.
2. MongoDB isolado validado.
3. Índices e concorrência testados nesse ambiente.
4. Flags confirmadas desligadas por padrão.
5. Identidade PN/LID, propriedade e isolamento por grupo validados.
6. Ledger e recuperação de recompensas validados.
7. Regressão de Tico Pets, PetSpawn, CarteiraGrupo e Router aprovada.
8. Backup confirmado.
9. Rollback ensaiado.
10. Métricas e limites operacionais aprovados.
11. Administradores e participantes do grupo piloto informados.
12. Fallback textual e apresentação Tico validados.

Um ponto só é aprovado quando o chamador fornece o valor booleano `true`. Campos ausentes, falsos ou de tipo diferente mantêm o portão pendente. A percentagem do checklist é um indicador de preparação, não uma autorização automática para activar o sistema.

## 4. Métricas e limites

O avaliador `avaliarIndicadoresPiloto` recebe um snapshot agregado. Não guarda métricas, não recolhe mensagens e não foi ligado a um colector de produção neste lote.

Indicadores operacionais obrigatórios:

- `pendingRewards`
- `stuckBattles`
- `battleTimeouts`
- `operationLatencyMsP95`
- `cardDeliveryFailures`
- `validationErrors`
- `enabledGroups`

Cada indicador exige um limite externo explicitamente aprovado: `maxPendingRewards`, `maxStuckBattles`, `maxBattleTimeouts`, `maxOperationLatencyMsP95`, `maxCardDeliveryFailures`, `maxValidationErrors` e `maxEnabledGroups`. O código não define valores de produção. Sem métricas completas ou sem todos os limites, o resultado é `BLOCKED` e a expansão não é autorizada.

### Incidentes de pausa imediata

Qualquer contagem superior a zero nestes sinais produz estado `PAUSE`:

- `ownerGroupMismatch`: indivíduo associado ao proprietário ou grupo errado;
- `duplicateRewards`: recompensa duplicada;
- `lostState`: encontro, progresso ou batalha perdido;
- `unauthorizedCollectionAccess`: acesso indevido a uma coleção;
- `legacyRegression`: regressão do Tico Pets ou de outro módulo legado;
- `disableFailure`: incapacidade de desactivar uma funcionalidade;
- `unbudgetedBalanceGrowth`: crescimento de saldo não autorizado.

Ultrapassar qualquer limite aprovado também produz `PAUSE`. Apenas um snapshot completo, válido e dentro de todos os limites produz `HEALTHY` e `expansionAllowed: true`.

## 5. Sequência de lançamento

1. **Local:** suites unitárias, regressão, verificação global e pré-check de configuração.
2. **Integração isolada:** usar MongoDB de teste, índices reais e concorrência; nunca reutilizar a base de produção.
3. **Leitura:** validar consultas e cartões sem permitir mutações de jogadores.
4. **Piloto opt-in:** escolher um único grupo e confirmar os 12 portões antes de qualquer activação.
5. **Funções básicas:** activar apenas os domínios aprovados, um de cada vez; recolher métricas e observar.
6. **Combate:** manter PvP separado até passar testes de persistência, timeout, resolução e balanceamento próprios.
7. **Expansão:** aumentar o limite de grupos somente depois de um período de observação e de um relatório `HEALTHY`.

Nenhuma etapa desta sequência foi executada contra serviços reais no Lote H.

## 6. Pausa e rollback

1. Desligar a flag do domínio afectado ou retirar o grupo da respectiva allowlist.
2. Confirmar que novas operações são recusadas.
3. Verificar operações em resolução antes de qualquer correcção.
4. Preservar documentos, recibos, ledgers e histórico.
5. Reproduzir o incidente em ambiente isolado.
6. Corrigir, testar novamente e repetir o pré-check.
7. Recomeçar num único grupo de teste, nunca por activação global.

Não apagar colecções, não limpar backups, não corrigir XP manualmente e não converter dados do Tico Pets como resposta a um incidente.

## 7. Estado após o Lote H e a Fase 10

- Implementação técnica local: **8/8 lotes concluídos**.
- Testes unitários de Tico Creatures: **198/198**.
- Integração MongoDB isolado: **7/7**.
- Regressão CarteiraGrupo: **12/12**.
- Regressão PetSpawn: **3/3**.
- Total de testes aprovados nesta validação: **220/220**.
- Pré-check local de 16/12/2026: as quatro funcionalidades estavam **DESLIGADAS**, sem grupos configurados e sem entradas inválidas ou duplicadas.
- O avaliador de métricas existe, mas o pipeline de recolha e armazenamento ainda não está ligado aos serviços.
- A Fase 10 testou sete cenários essenciais com MongoDB 9.0.8 isolado, incluindo criação real de índices, unicidade, ledger concorrente, encontro, captura e batalha.
- A integração foi feita numa instância standalone temporária; replica set, testes de falha/reinício, matriz de concorrência ampliada e ensaio do ciclo completo de recuperação continuam pendentes.
- O piloto real, aprovação formal das fórmulas e limites, escolha de grupo, backup/rollback ensaiados, recolha de métricas e expansão continuam por realizar.

**Conclusão:** os lotes técnicos e a primeira fatia de integração isolada estão concluídos. O produto ainda não está pronto para produção. O próximo avanço depende de testes ampliados de persistência e recuperação, telemetria operacional, aprovação formal do design e dos limites e conclusão dos portões do piloto. Consulte [10 — Integração Isolada](10-integracao-isolada.md) para o relatório de execução.
