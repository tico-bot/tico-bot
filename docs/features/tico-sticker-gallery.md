# Tico — Galeria de figurinhas (Lote 3)

## Auditoria e arquitetura

- O modelo existente `models/media/StickerPack.js` e a coleção `sticker_packs` armazenavam somente o WebP por grupo, nome, categoria e autor. Os quatro comandos existentes escreviam diretamente no modelo.
- O modelo foi evoluído de forma retrocompatível: áudio, duração, hash, contador de usos, autoria pública opcional e estado de visibilidade. Grupos antigos continuam usando o mesmo idGrupo e seus registros sem slot permanecem válidos.
- `services/tico-media/sticker-gallery.js` centraliza acervos, cotas, busca, categorias, mídia, revisão e envio. `sticker-access.js` compartilha a autenticação, autorização de grupo, política de plano e identidades verificadas com o Studio.
- `StickerGalleryAction` guarda somente referências e tipo da ação (favorito/denúncia), sem cópia do arquivo. A mídia pública é o próprio documento do acervo pessoal, não um segundo blob. Cópias independentes em acervos diferentes têm ciclos de vida separados; dentro de um acervo, nome e hash são únicos.
- A deduplicação remove EXIF/XMP/ICC, e o hash considera visual e som. Os registros legados sem hash são preservados; não há migração destrutiva. Novos índices parciais e slots contabilizam registros legados e protegem a cota contra concorrência entre instâncias. Índices são garantidos na primeira operação de escrita.

## Interface e uso

- `galeria.html` reúne Minhas, Favoritas, Comunidade e Grupos. Busca por nome, categoria ou código de uma publicação, filtro de áudio, ordenação e paginação. Prévia visual carregada sob demanda; áudio só é recuperado ao abrir a figurinha, sem reprodução automática.
- No Tico Studio, a prévia autenticada pode ser guardada no acervo pessoal ou no pacote de um grupo administrado. A operação exige confirmação de autorização de uso. Envio ao WhatsApp é separado e explícito.
- No pacote de grupo, administradores continuam usando /figsalvar, /figlista, /figenviar e /figremover. O áudio é mantido se a referência original puder ser recuperada da mesma conversa; quando o WhatsApp omite áudio e a referência não está disponível, não há reconstrução do som. O contador de uso incrementa após confirmação de envio.
- O usuário pode renomear, recategorizar e excluir sua criação. Favoritos são referências de figurinhas pessoais e comunitárias visíveis; não exportam mídia privada de grupos. O código de publicação é o ID estável da figurinha e funciona na busca.
- Limites: 60 itens pessoais, 30 por grupo, 120 favoritos; 12 resultados por página, WebP ≤1 MB com margem para metadados, áudio ≤512 KiB, duração ≤25,25 s e até 400 quadros. Não alteram preços ou assinaturas. Privado gratuito; operações web de escrita/envio de grupo exigem acesso completo e autorização atual.

## Visibilidade e moderação

O acervo pessoal é privado por padrão. Somente seu titular solicita publicação e declara direitos sobre a mídia. A publicação permanece pendente até revisão humana pelo proprietário do Tico no painel admin. Não se divulga JID, nome de grupo nem metadados ocultos. Publicações são visíveis apenas à comunidade autenticada; nome público é o username. Denúncia suspende a exposição até nova revisão, sem punição automática da conta. O titular pode retirar a exposição a qualquer momento. Alterações de nome/categoria retiram a publicação. A decisão administrativa exige o estado e a revisão atual, evitando aprovar uma versão alterada durante a revisão.

A conta administrativa reutiliza adminAuth e a identidade de proprietário já utilizada no suporte (TICO_SUPPORT_OWNER_JID, com fallback para o destinatário proprietário verificado). A área fica dentro de admin.html. As mídias privadas nunca entram na fila administrativa. Conta que remove suas credenciais web tem suas criações retiradas da exposição comunitária, mas o comportamento legado de não apagar os dados do jogo permanece. O usuário pode excluir cada mídia; solicitações de eliminação mais ampla continuam no suporte de privacidade.

A tela apresenta aviso específico de persistência, autorização, revisão e links para os documentos jurídicos vigentes. Os documentos oficiais versionados não foram alterados silenciosamente. Antes de publicação comercial, eventual revisão dos termos oficiais deve seguir o fluxo jurídico/versionamento existente.

## Rotas

- POST /api/studio/save: referência à prévia própria e válida, nome, categoria, escopo e direitos.
- GET /api/gallery: lista paginada, autenticação normal e escopo; GET /api/gallery/:id/media: somente mídia visível; visual=1 não inclui áudio.
- PATCH /api/gallery/:id e DELETE /api/gallery/:id: exclusividade do titular ou administrador autorizado do grupo.
- PUT /api/gallery/:id/favorite; POST /api/gallery/:id/publish, /report e /send: ações independentes. O envio valida destino, bloqueio e plano. O requestId impede reenvio duplicado durante a janela de cinco minutos; o sistema não retenta envio incerto automaticamente.
- GET /api/admin/stickers, GET /api/admin/stickers/:id/media e POST /api/admin/stickers/:id/review: acesso exclusivo do proprietário, restrito aos estados de revisão/público.

## Validação local

Testes com MongoDB temporário isolado, áudio de teste sintético, WebP longo de 250 quadros (25 s) e simulação de mensagens. Cobertura de isolamento, sessão, metadados, duplicidade, autorização de publicação, decisão de revisão, favoritos, denúncia, contador, salvamento do Studio, destino de grupo e concorrência de cota legada. Navegador Chrome em 1440, 390 e 320 px, galeria e Studio; revisão administrativa em desktop. Nenhum dado ou contato real foi usado. Nenhum deploy ou push.
