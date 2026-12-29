# Tico Studio — Lote 2

Editor web autenticado de figurinhas estáticas, animadas e sonoras. A entrada é exclusivamente mídia enviada pelo próprio usuário, com confirmação de autorização de uso. Não há busca de mídia externa nem captura de conteúdo de visualização única.

## Fluxo

1. Abra `studio.html` pelo perfil, menu ou área de funcionalidades.
2. Escolha imagem, GIF ou vídeo; selecione o trecho e o modo. O áudio pode vir do vídeo ou de arquivo separado. É possível editar enquadramento, proporção, borda, texto e remoção de fundo de imagens estáticas.
3. Gere a prévia e, se desejar, baixe o WebP ou confirme o envio ao próprio WhatsApp ou a um grupo autorizado.
4. A prévia tem validade de cinco minutos e pode ser descartada. O WebP baixado contém somente o visual; o áudio é anexado ao enviar a figurinha sonora pelo Tico.

## Reutilização

- `sticker-edit-policy.js`: valida formato e intervalo, duração e aparência.
- `sticker-studio.js`: coordena os serviços já existentes de imagem, vídeo, áudio, remoção de fundo e metadados. Não instala outro modelo, serviço de IA ou conversor.
- `figurinha.js`, `audio-sticker.js`, `stickers.js`: conversão compartilhada, sem acelerar o recorte explícito; o comportamento anterior sem intervalo permanece.
- `identity.js`, `tico-group-panel-access`, `tico-group-access-policy`, `bot-access-policy`: identidade e autorização no servidor, verificadas também no envio.
- No site: Tico Inteligente, configuração de API, sessão, navegação, design system e componente image-cropper reutilizados. O processamento ocorre na API do bot (Render), não no Vercel.

## Contrato e limites

- GET /api/studio/config: limites e modos.
- POST /api/studio/render: JSON protegido, visual até 8 MiB e áudio até 5 MiB; duas conversões simultâneas no serviço e uma por conta; formato/duração verificados antes da conversão.
- Entrada temporal de até 35 s; saída selecionada de até 10, 15, 20 ou 25 s conforme modo; tamanho máximo de 1 MB incluindo reserva para metadados.
- DELETE /api/studio/previews/:id: descarta a prévia pertencente à conta.
- POST /api/studio/send: apenas a prévia da própria conta, com destino private ou grupo em que a conta tenha autorização de configuração e acesso completo; a conversa privada continua gratuita. Revalida conta, bloqueio, plano e permissões. Envio único por prévia; não retenta envio incerto automaticamente.
- Até 24 prévias temporárias em memória, cinco minutos cada. Não há persistência de upload ou galeria nesta etapa. O arquivo temporário de conversão é limpo ao finalizar. Cancelamento no cliente aborta trabalhos FFmpeg e descarta resultados; eventual remoção de fundo já em andamento pode terminar sem envio.

## Comandos

- `/s 00:02-00:07`
- `/sa 00:05-00:10`
- `/sa15 00:05-00:20`
- `/sa20 00:00-00:20`
- `/sa25 00:00-00:25`

Responda ao vídeo ou envie o comando na legenda. Os modos anteriores (sem intervalos) continuam disponíveis. O `/sahd` mantém seu comportamento anterior.

## Limitações

Animação WebP existente não é aceita como fonte do editor: utilize o GIF ou vídeo original. A remoção de fundo atua em imagem estática. Arquivos e destinos reais não foram usados nos testes; a API e a sessão WhatsApp precisam estar disponíveis para envio real. A galeria e os pacotes persistidos pertencem ao Lote 3.
