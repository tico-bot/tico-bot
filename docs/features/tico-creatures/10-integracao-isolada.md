# Tico Creatures — Fase 10: Integração isolada

**Estado:** primeiro ciclo de integração local concluído; prontidão total para piloto ainda não aprovada.  
**Data da execução:** 16/12/2026  
**Escopo:** testar os modelos Mongoose e os casos de uso críticos contra uma instância MongoDB descartável, sem utilizar a instância do Tico Bot.

## 1. Resultado desta fase

Foi iniciada uma segunda instância MongoDB 9.0.8 exclusivamente para testes:

- Endereço: `127.0.0.1:27018`.
- Directório de dados temporário: `D:\Temp\tico-creatures-it-20261216\db`.
- Base de dados: `tico_creatures_it_20261216`.
- Sem credenciais, limitada ao loopback.
- A instância de serviço já existente na porta 27017 não foi consultada nem modificada.
- Após os testes, a instância temporária foi encerrada e todo o seu directório foi removido.
- A base de dados de teste era eliminada antes e depois da suite, sempre limitada ao prefixo reservado `tico_creatures_it_`.

**Integração MongoDB: 7/7 testes aprovados.**

## 2. Cenários executados contra MongoDB real isolado

| Cenário | Resultado |
|---|---|
| Ligação Mongoose, colecções e criação dos índices declarados | Aprovado |
| Persistência de Creature e CreatureCollection; unicidade por proprietário/grupo | Aprovado |
| Índices parciais para encontro activo e treino activo | Aprovado |
| Ledger de XP: duas aplicações concorrentes, um único crédito | Aprovado |
| Criação concorrente de encontros: apenas uma vaga activa | Aprovado |
| Captura concorrente/idempotente: apenas um indivíduo materializado | Aprovado |
| Batalha PvP: CAS de acções, rejeição de duplicado e histórico persistido | Aprovado |

Os testes usam modelos Mongoose reais, índices criados pela própria ligação e operações de leitura/escrita na base isolada. Não são stubs ou mocks de persistência.

### Limites da validação

- O MongoDB usado foi uma instância standalone, não um replica set.
- Não foram testadas transacções multi-documento.
- Não foi simulado um reinício forçado do servidor MongoDB durante uma operação.
- A recuperação do ledger após uma falha entre o crédito e a confirmação continua coberta por testes unitários com modelos controlados, mas não por um corte de processo nesta fase.
- Os limites e índices de todos os domínios ainda precisam de uma matriz de concorrência mais ampla antes do piloto.

## 3. Segunda barreira das feature flags

A fase anterior tinha identificado que a flag era verificada nos handlers, mas não nos próprios casos de uso. Essa lacuna foi fechada.

Os serviços de exploração/captura, progressão, equipa/técnicas e batalha agora recebem um verificador `isEnabled` e voltam a validar o groupId imediatamente antes de qualquer operação mutável. Os serviços utilizados pelos handlers passam a política central de activação; as factories puras mantêm um comportamento permissivo por omissão para permitir testes isolados e composição explícita.

Foram acrescentados quatro testes com modelos deliberadamente proibidos: se a operação tentasse consultar ou alterar a persistência antes de verificar a flag, o teste falharia. Os quatro cenários foram aprovados.

## 4. Compatibilidade Mongoose

A integração expôs avisos de depreciação para a opção antiga `new: true` em `findOneAndUpdate`. As 23 ocorrências dos serviços Tico Creatures foram convertidas para `returnDocument: 'after'`, preservando o comportamento de retorno do documento actualizado.

A suite de integração repetida passou sem esses avisos.

## 5. Suites e integridade após as alterações

| Suite | Resultado |
|---|---:|
| `npm run test:creatures` — unitários e handlers | 198/198 |
| `npm run test:creatures:integration` — MongoDB isolado | 7/7 |
| `npm run test:progressao` — CarteiraGrupo legado | 12/12 |
| `npm run test:pet-spawn` — PetSpawn legado | 3/3 |
| **Total desta validação** | **220/220** |

`npm run check`:

- 763 ficheiros analisados;
- 728 ficheiros JavaScript;
- 7 ficheiros JSON;
- zero falhas de sintaxe;
- zero falhas JSON;
- zero marcadores problemáticos.

`git diff --check`: sem erros. Permanecem apenas avisos de conversão LF/CRLF em ficheiros Windows já alterados.

## 6. Repetir a integração manualmente

A suite só aceita uma URI explícita com host, porta e nome de base estritamente reservados. Recusa ligações remotas, credenciais, parâmetros, portas diferentes ou bases fora do prefixo de teste.

Iniciar uma instância descartável numa primeira janela PowerShell, usando uma pasta nova:

```powershell
$root = 'D:\Temp\tico-creatures-it-local'
New-Item -ItemType Directory -Force -Path "$root\db" | Out-Null
& 'C:\Program Files\MongoDB\Server\9.0\bin\mongod.exe' --dbpath "$root\db" --port 27018 --bind_ip 127.0.0.1 --noauth
```

Executar os testes numa segunda janela:

```powershell
Set-Location 'D:\Projects\Project\Bots\Tico-Bot'
$env:TICO_CREATURES_TEST_MONGO_URI = 'mongodb://127.0.0.1:27018/tico_creatures_it_manual'
npm run test:creatures:integration
Remove-Item Env:TICO_CREATURES_TEST_MONGO_URI
```

**Atenção:** a suite apaga a base de dados indicada no início e no fim. Usar exclusivamente uma base temporária com o prefixo `tico_creatures_it_`. Nunca copiar a URI da aplicação, do ficheiro `.env` ou do serviço principal.

## 7. Estado dos 12 portões para piloto

| Portão | Estado em 16/12/2026 | Evidência / pendência |
|---|---|---|
| Regras e espécies aprovadas | **Pendente** | A proposta de design ainda não foi congelada. |
| MongoDB isolado validado | **Parcial** | Standalone local testado; falta ciclo de integração com replica set e teste de reinício. |
| Modelos e índices validados | **Parcial** | Índices criados; unicidade e concorrência crítica testadas, falta matriz integral. |
| Flags desligadas por padrão | **Aprovado localmente** | Pré-check e segunda barreira nos serviços testados. |
| Identidade, propriedade e grupo | **Aprovado localmente** | Suites PN/LID, isolamento e validação de proprietário/grupo aprovadas. |
| Ledger e recuperação | **Parcial** | Crédito concorrente idempotente no MongoDB; falta ensaio de falha abrupta no ciclo completo. |
| Regressão do legado | **Aprovado localmente** | CarteiraGrupo 12/12, PetSpawn 3/3 e suite principal 198/198. |
| Backup confirmado | **Pendente** | Não foi feito backup de produção nem de um ambiente persistente de piloto. |
| Rollback ensaiado | **Pendente** | Não houve alteração nem reversão de ambiente real. |
| Métricas e limites aprovados | **Pendente** | O avaliador existe; o colector não está ligado e os limites ainda não foram aprovados. |
| Administradores do piloto informados | **Pendente** | Nenhum grupo foi escolhido ou contactado. |
| Fallback textual validado | **Parcial** | Testes de formatação/fallback locais; falta confirmação em clientes WhatsApp reais. |

## 8. Limites operacionais preservados

- Nenhuma conexão foi feita à instância MongoDB de serviço da porta 27017.
- Nenhuma sessão WhatsApp foi iniciada, reiniciada ou alterada.
- Nenhuma feature flag foi ligada e nenhuma allowlist foi preenchida.
- Nenhum dado de jogador ou Tico Pets foi importado, migrado, apagado ou convertido.
- Nenhum serviço de `src/services`, handler legado de Tico Pets, PetSpawn ou CarteiraGrupo foi alterado.
- Não foi feito commit, push ou deploy.

## 9. Próxima etapa

A primeira fatia de integração isolada está aprovada. Antes de um piloto, falta completar os testes de falha/reinício e replica set, ensaiar backup e rollback num ambiente de teste persistente, ligar a recolha operacional de métricas e obter aprovação formal do design e dos limites.

**Conclusão:** a integração real de persistência já deixou de ser apenas hipotética — sete cenários essenciais foram exercitados numa instância MongoDB independente. Isto ainda não autoriza activar grupos nem lançar o Tico Creatures.
