# Tico — Mural comunitário (Lote 7)

## Ativação e comandos
- Os dois recursos são independentes e vêm desativados. Administrador habilita pelo painel do grupo ou `/mural configurar destaques on`, `/mural configurar sugestoes on`; limiar de 2–20 reações, padrão 3.
- Reações ⭐ ou 🌟 indicam uma mensagem de texto recente observada pelo Tico após moderação. Qualquer substituição por outro emoji ou retirada cancela o voto; a pessoa conta uma vez, sem autopromoção.
- Autor responde à própria mensagem original com `/destaque publicar confirmar`. A autoria e o digest do texto são verificados, não se confia em uma citação forjada. Sem consentimento ou abaixo do limiar, o conteúdo não aparece aos outros membros.
- `/destaque retirar <código>` e `/sugestaogrupo retirar <código>` também funcionam no privado, inclusive sem renovação do plano.
- `/sugestaogrupo criar confirmar <ideia>`, votar, desvotar, listar, retirar, aceitar/recusar. Ideias são separadas dos chamados privados `/sugerir` e `/sugestao`; não disparam tickets, transferências, IA ou notificações automáticas.
- `/mural denunciar <código> <spam/harassment/privacy/inappropriate/other>`; privacidade oculta imediatamente, duas denúncias distintas ocultam para revisão. Administrador pode remover ou restaurar após revisar. Decisão sobre sugestões é registrada no item.
- `/mural revisar`, `/mural remover <código> confirmar`, `/mural restaurar <código> confirmar`. Identidade de denunciantes não é apresentada.

## Arquitetura e privacidade
- Reutiliza identidade PN/LID verificada, metadados atuais, autorização de grupo/planos da agenda, cache de configuração, digest, sanitização central e formatador de mensagens. O atendimento privado e Notas sociais não são reutilizados como armazenamento porque possuem públicos diferentes.
- `CommunityBoardEntry` reúne destaques/sugestões com espaço limitado, expiração, revisão atômica, votos deduplicados e código opaco. Até 60 itens de cada tipo por grupo; até 300 votos por item; candidaturas sem consentimento expiram em 24 h, publicação consentida em sete dias.
- Cache volátil limitado a 3.500 referências com digest e autoria por 30 minutos. Não arquiva conversa, anexos, citações completas ou textos não autorizados. Não publica conteúdo temporário, visualização única, mídia, encaminhamentos, links, contatos ou menções.
- Eventos nativos Baileys de reação, edição, revogação e exclusão retiram ou atualizam a publicação. Ativação de mensagens temporárias desativa destaques e limpa conteúdos anteriores; saída do autor retira conteúdo, saída do bot elimina o mural. Eventos ocorridos enquanto o bot estiver indisponível só podem ser tratados quando o WhatsApp os entregar; retirada explícita permanece disponível, e o TTL limita retenção.
- Desativar recursos retira conteúdo e avança a versão lógica da configuração, evitando reexibição por evento concorrente ou reativação.
- Painel de grupos (não painel administrativo global): seção Mural com configurações, pesquisa, sugestões compartilhadas, votação, denúncias e fila de revisão; administradores/moderadores conforme autorização vigente, membros comuns usam os comandos no grupo.

## Validação
Testes com MongoDB isolado, aliases PN/LID, concorrência, voto retirado, citação falsa, expiração, remoção, isolamento, sessão e permissão. Catálogo exportado da fonte central: 668 nomes, 533 principais, 135 aliases, 611 ações documentadas. Navegador em 1440/390/320 px com fixtures, sem comunicações reais, push ou deploy.
