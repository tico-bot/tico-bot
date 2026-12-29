# Lote 9 — Migração do Tico Pets

## Política e limites
O Tico Pets será aposentado, sem apagar documentos antigos. A política ARCHIVE_ONLY_V1 preserva o histórico original de pets ativos, coleção, abrigo, treino, itens reconhecidos e configuração de spawn. Não há conversão automática em espécies de Teralume ou compensação automática em Prata. O acervo conserva cópias divergentes e registros sem identidade confirmada; não os atribui a outras pessoas. Dados globais não são convertidos em dados de grupos.

## Modos operacionais
- legacy (padrão até lançamento aprovado): funcionalidade antiga disponível por comando direto.
- frozen: trava as operações do legado, inclusive loja, spawn e limpeza periódica, para preservar o acervo. As outras atividades continuam sujeitas ao congelamento de todos os escritores durante o corte.
- retired: apresenta redirecionamentos aos novos comandos, o perfil de criatura e !acervocriatura para consulta do histórico próprio. Não executa ações equivalentes automaticamente.
- Valor inválido congela o legado. Não define retired até verificar a execução, o acervo e a janela de corte.

## Migração controlada
Antes de qualquer produção: suspender todos os processos que escrevem na base (bot principal, sentinela, API, trabalhadores e jobs), gerar e verificar backup completo fora da base de trabalho, identificar o banco e a execução aprovados, testar restauração em ambiente isolado, verificar consistência de identidades e executar dry-run. A leitura usa snapshots BSON canônicos com SHA-256, não chama getCarteira nem une documentos de carteira. O arquivo por execução é idempotente, com índice único por fonte e execução. A verificação compara o manifesto arquivado à origem, não altera origem, falha diante de divergência e não disponibiliza uma execução incompleta.

A CLI deste lote aceita somente MongoDB local isolado, porta 27181, replica set tico_creatures_it_rs e base tico_creatures_it_lote9. Use TICO_LEGACY_PETS_TEST_URI com esse destino:
- npm run pets:migration -- --dry-run
- TICO_PETS_MODE=frozen; npm run pets:migration -- --apply --run <id> --confirm-isolated <banco>
- npm run pets:migration -- --verify --run <id>

Não executar em produção. A aprovação do piloto e a preparação do procedimento de produção são etapas do Lote 10. O ID de arquivo verificado deve ser configurado em TICO_PETS_ARCHIVE_RUN_ID para disponibilizar !acervocriatura. O comando só exibe registros da identidade verificada e escopo corrente; o acervo bruto não é publicado.

## Retorno
Se o piloto falhar, mantenha frozen e não disponibilize o acervo divergente. Como as fontes não são removidas, o retorno controlado ao modo legacy é possível antes da abertura ao público, após comparar o backup e o estado dos escritores. Não reabilitar o legado sem autorização.

## Validação
Testes isolados comprovam dry-run, imutabilidade da fonte, idempotência, escopo PN/LID e grupo/privado, recusa de corrupção e divergência.

Configure o mesmo TICO_PETS_MODE na API do site e nas instâncias do bot. O site reutiliza a ponte HMAC para solicitar somente o companheiro do titular autenticado, sem expor o arquivo histórico. Se a ponte estiver indisponível, o perfil continua funcional sem reapresentar os Pets antigos. Durante o corte todos os escritores devem permanecer suspensos.

**Atualização do Lote 10:** a CLI passou a suportar, além do modo exclusivamente isolado deste lote, um modo de produção explicitamente confirmado, com URI própria, replica set, comprovante recente de backup/restore e declaração de escritores parados. Consulte [Lote 10](20-lote10-validacao-lancamento.md). Nenhuma execução de produção foi realizada.
