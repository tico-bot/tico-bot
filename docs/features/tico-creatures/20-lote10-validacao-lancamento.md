# Lote 10 — Balanceamento, monitorização e lançamento

**Escopo:** finalizar localmente a implementação do Tico Criaturas 2.0. Não iniciar o bot, publicar, ativar grupos ou migrar dados reais nesta etapa.

## 1. Balanceamento verificado

`npm run check:creatures-balance` executa o motor real com sementes determinísticas. Matriz: 12 espécies, 132 pares ordenados, 8 sementes, níveis 1, 25 e 100, total de 3.168 duelos por execução. As posições de desafiante e adversário são igualmente representadas. Os pontos de desenvolvimento seguem a fórmula centralizada e a quantidade de técnicas equipadas respeita a regra de espaços real. O comportamento simulado é uma estratégia simples de ataque e cura; não representa todos os jogadores, formas, equipes e modos cooperativos.

A primeira rodada revelou desvantagem expressiva de Zuneco e Musgato. Ajustes:
- Zuneco: Estalo Rápido, poder 22 → 30 e intervalo 2 → 1.
- Musgato: Véu de Esporos, poder 18 → 24.
- Fulgorim: Pó de Cinza, poder 20 → 26 e intervalo 2 → 1.
- Brotillo: recuperação da técnica-assinatura de 18% → 28%.
- Técnicas defensivas passaram a reduzir o dano em 55% (Guarda comum reduz 35%) e ganharam prioridade 3. Snapshots antigos sem potência defensiva mantêm sua regra.
- O motor rejeita participantes desconhecidos e ações duplicadas em vez de tratá-los como oponentes.

| Nível | Partidas | Vitória do desafiante | Duração média | Maior duração | Taxa de vitória extrema |
|---|---:|---:|---:|---:|---|
| 1 | 1.056 | 48,77% | 4,01 turnos | 7 | 18,18%–81,82% |
| 25 | 1.056 | 50,57% | 4,16 turnos | 8 | 20,45%–80,11% |
| 100 | 1.056 | 50,38% | 4,35 turnos | 8 | 25,57%–78,98% |

Nenhuma espécie ficou fora do intervalo diagnóstico de 15% a 85% nesta matriz; ainda existem vantagens e estilos distintos. O piloto humano deverá medir as taxas por espécie e modo. Não é uma promessa de equilíbrio perfeito.

Economia: captura livre preservada; nenhum item novo comprado com dinheiro real, nenhum preço alterado e nenhuma Prata criada por esta fase. As regras existentes permitem até 105 XP por criatura/dia no melhor cenário (dois treinos, uma recompensa de batalha, uma expedição), mínimo teórico de 314 dias para nível 100 partindo do zero. O teto de pontuação sazonal continua oito pontos/dia. Expedições não geram Prata diretamente; distribuem itens de criatura e XP, com estoque limitado. A loja e o comércio continuam usando a carteira central e a proteção de transações.

## 2. Observabilidade

Ativação explícita: `TICO_CREATURES_METRICS_ENABLED=true`. Reutiliza a coleção de logs operacional, com retenção de 30 dias e um agregado por minuto (índice único). Sem texto das mensagens, JIDs, nomes, valores de saldo ou identificadores de ações. O dispatcher dos jogos de criatura registra volume, histograma de latência, falhas de envio e avisos/erros de validação; falhas de persistência não interrompem a resposta do jogo. A telemetria inclui consultas públicas e privadas que passam por esse dispatcher. A ausência de amostras não é considerada saudável.

Endpoint interno com a autenticação HMAC existente: `POST /internal/bot/creatures/pilot-metrics`, corpo vazio. Retorna apenas contagens agregadas e informação de cobertura. Consulta os grupos habilitados por allowlist e opt-in, ledgers pendentes há mais de dois minutos, batalhas vencidas há mais de dois minutos e encerramentos por inatividade/limite na última hora. Não altera estado. Se a coleta falhar, responde 503. Para o painel ou monitoramento automatizado posterior, utilizar a ponte autenticada; nunca publicar um endpoint aberto.

Limites sugeridos para o piloto de um grupo, por janela de 60 minutos (precisam de aprovação operacional): zero recompensas pendentes antigas, zero batalhas presas, até dez encerramentos por prazo, latência p95 ≤ 3 s, até três falhas de envio, até vinte avisos/erros, até um grupo habilitado. Os incidentes críticos continuam com tolerância zero. O avaliador existente nunca declara expansão aprovada por falta de métricas ou aprovação: os incidentes de integridade exigem auditoria explícita. Um processo reiniciado não prova cobertura de toda a frota; conferir ambos os números e a API.

## 3. Portões de lançamento

- `npm run check`, `npm run check:creatures-pilot`, `npm run check:creatures-balance`, suíte geral e integração MongoDB isolada.
- Pré-check agora cobre sete domínios, valida valores exatos das flags e exige um ID de acervo válido para o modo retired. O ID ainda precisa corresponder a uma execução VERIFIED no banco.
- `TICO_CREATURES_EXPLORATION_ENABLED / _GROUPS`
- `TICO_CREATURES_PROGRESS_ENABLED / _GROUPS`
- `TICO_CREATURES_TEAM_ENABLED / _GROUPS`
- `TICO_CREATURES_BATTLE_ENABLED / _GROUPS`
- `TICO_CREATURES_ECONOMY_ENABLED / _GROUPS`
- `TICO_CREATURES_COMMERCE_ENABLED / _GROUPS`
- `TICO_CREATURES_LEAGUE_ENABLED / _GROUPS`

Cada domínio requer flag true, allowlist válida e opt-in persistido do grupo (`ticoCriaturasAtivo=true`), com bot ativo. Nenhum grupo real foi incluído nesta etapa. Somente aprovação explícita permite push/deploy ou iniciar o piloto. O código e o lançamento são marcos separados.

## 4. Procedimento de migração de produção (não executado)

1. Aprovar janela de manutenção e política ARCHIVE_ONLY_V1 com Felipe. Suspender todos os escritores, incluindo bots principal e Sentinela, API web, scripts e agendadores. Configurar `TICO_PETS_MODE=frozen` em todos os serviços quando retomados.
2. Criar backup integral por ferramenta oficial do provedor, com cobertura de coleções, índices e configuração relevante. Ensaiar restauração num banco descartável. Não usar a cópia de teste como backup real.
3. Produzir comprovante local JSON: `database`, `backupReference`, `manifestSha256` (hash SHA-256 do manifesto real), `createdAt` (ISO), `restoreVerified:true`, `writersStopped:true`. O comprovante é uma declaração operacional; a CLI valida formato, banco, recência e declarações, não prova de forma independente a parada de processos nem a integridade do backup remoto. Conferir a evidência real antes de prosseguir.
4. Definir `TICO_LEGACY_PETS_PRODUCTION_URI` exclusivamente no terminal autorizado, com base explícita e credencial mínima. Não copiar credencial para comandos, logs, chat ou repositório. A CLI não usa a URI padrão da aplicação. Exige replica set e confirma o banco antes de qualquer escrita no acervo.
5. Executar `npm run pets:migration -- --dry-run --production-database <base>`; revisar resumo de divergências e registros sem identidade.
6. Apenas com autorização, backup verificado e escritores parados: `npm run pets:migration -- --apply --production-database <base> --run <id> --backup-receipt <arquivo-json> --writers-stopped yes`. A variável de modo precisa ser frozen. A operação só escreve no arquivo histórico verificado: não altera carteiras, saldos, Pets, coleções existentes ou spawn.
7. Executar `npm run pets:migration -- --verify --production-database <base> --run <id>`; comparar digest, contagens e estado VERIFIED. Se houver divergência, não abrir o acervo. Nunca alterar uma execução bloqueada; investigar e usar novo ID após resolver a causa.
8. Configurar `TICO_PETS_ARCHIVE_RUN_ID=<id>` e `TICO_PETS_MODE=retired` de forma consistente no bot e no site. Se houver falha, preservar frozen. O histórico fica somente leitura e não gera criaturas, XP ou Prata automaticamente.
9. Depois de aprovar as regras e avisar administradores, começar com um grupo voluntário: exploração, progressão, equipe; depois economia, mercado, combate e liga, cada um após validação do anterior. Uma janela de observação de no mínimo 24 horas por etapa é recomendada. Não ampliar para vários grupos antes de indicadores íntegros e aprovação.
10. Em caso de incidente, desativar flags, suspender escritas, conservar logs e ledgers, comparar com backup sem restaurar por cima de alterações novas. Reativação do legado só mediante autorização específica; nunca apagar dados para resolver uma falha.

### Limites

O ensaio local usa dados fictícios, replica set descartável, backup BSON de fixture e verificação do arquivo após reinício. Não equivale a restaurar o banco real do Tico. O piloto em um grupo real, a migração de produção e a distribuição de lançamento continuam dependentes de autorização, backup real e dados de telemetria reais.

## 5. Evidência da validação local

- Bot: 3.205 testes aprovados, zero falhas.
- MongoDB replica set isolado: 48 testes aprovados, zero falhas. Fixture BSON restaurada com digest idêntico; o acervo de uma execução fictícia continuou verificado depois de encerrar e iniciar a instância temporária novamente. Diretório temporário removido, sem acessar a instância de produção.
- Site e API: 301 + 212 testes aprovados, zero falhas e zero vulnerabilidades no audit da API.
- Total: 3.766 testes aprovados (baterias sem dupla contagem). Pré-check confirmou todos os sete domínios desligados localmente e Pets em modo legacy; nenhuma ativação, push ou deploy.
- Progresso técnico: 10/10 lotes. Prontidão operacional depende de aprovação, backup integral real, evidência de restauração e grupo piloto escolhido.
