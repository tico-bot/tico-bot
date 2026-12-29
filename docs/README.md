# Índice da documentação

A documentação do Tico Bot está separada por área para facilitar a manutenção e evitar que notas operacionais se misturem ao código-fonte.

## Arquitetura

- [Plano de arquitetura e centralização](architecture/PLANO-ARQUITETURA-CENTRALIZACAO-TICO-BOT.md) — diagnóstico, limites entre serviços, etapas implementadas e validações.

## Segurança

- [Investigação sobre mensagens de pagamento e convites](security/anti-link-payment-message-bypass.md) — hipóteses, evidências, proteções e limitações observadas no fluxo Anti-Link.
- [Auditoria Anti-Link — consulta e operação](security/anti-link-audit-operations.md) — endpoints administrativos, paginação por cursor, privacidade, responsabilidades entre Tico e Sentinela e validação local.

## Funcionalidades

- [Tico Creatures — Planeamento geral](features/tico-creatures/README.md) — índice, estado das oito etapas e regras de governança do RPG.
- [Tico Creatures — Etapa 0: Acervo Clássico](features/tico-creatures/00-acervo-classico-e-assets.md) — inventário de personagens legados e imagens ainda sem definição ativa.
- [Tico Creatures — Etapa 1: Fundamentação do universo](features/tico-creatures/01-fundamentacao-do-universo.md) — identidade proposta, mundo, Ressonância e regras gerais.
- [Tico Creatures — Etapa 2: Catálogo inicial](features/tico-creatures/02-catalogo-inicial-de-criaturas.md) — afinidades, raridades, atributos-base e 12 espécies originais candidatas.
- [Tico Creatures — Etapa 3: Captura e Exploração](features/tico-creatures/03-captura-e-exploracao.md) — habitats, encontros, estados, instrumentos de sintonia e proteção contra capturas duplicadas.
- [Tico Creatures — Etapa 4: Coleção e Desenvolvimento](features/tico-creatures/04-colecao-e-desenvolvimento.md) — identidade individual, propriedade, equipa, crescimento, treino, transformações e migração compatível.
- [Tico Creatures — Etapa 5: Sistema de Combate](features/tico-creatures/05-sistema-de-combate.md) — batalhas por turnos, afinidades, técnicas, dano, efeitos e integridade das sessões.
- [Tico Creatures — Etapa 6: Progressão e Recompensas](features/tico-creatures/06-progressao-e-recompensas.md) — níveis, XP de criaturas e Exploradores, patentes, missões, conquistas, economia, rankings, temporadas e desbloqueio de habitats.
- [Tico Creatures — Etapa 7: Arquitetura e Interface](features/tico-creatures/07-arquitetura-e-interface.md) — arquitetura de dados e módulos, índices, fluxos, segurança, compatibilidade, comandos e identidade visual Tico.
- [Tico Creatures — Etapa 8: Testes e Implantação](features/tico-creatures/08-testes-e-implantacao.md) — portões de qualidade, simulações, testes, piloto por grupo, monitorização, reversão e estado real da implementação.
- [Atividade semanal](features/atividade-semanal-tico.md) — regras, ativação e funcionamento da atividade semanal por grupo.

## Cobrança

- [Planos, cobrança e Tico VIP](billing/COBRANCA_TICO.md) — valores, transferências e funcionamento comercial.

## Mídia

- [Cache local de mídia](media/play-media-cache-local.md) — localização, estrutura e regras do cache externo de áudio e vídeo.

## API

- [API PPP](api/ppp-api.md) — rotas, autenticação e integração do backend PPP.

## Arquivo histórico

- [Nota antiga sobre fixação de perfil](archive/README_FIXAR_PERFIL.md) — registo histórico preservado; não é uma especificação técnica vigente.
- [Segunda Sentinela — preparação e ativação controlada](security/tico-sentinela-dupla.md) — namespaces independentes, proteção contra duplicidade e procedimento de pareamento autorizado.
