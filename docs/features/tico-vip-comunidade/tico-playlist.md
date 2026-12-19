# Tico Playlist

## Objetivo

Disponibilizar uma playlist pessoal para cada usuário nas instâncias do Tico VIP Comunidade. O usuário adiciona uma música pelo botão interativo do `/play` e pode consultar, reproduzir e remover as faixas salvas.

## Regras funcionais

- Recurso exclusivo de assinaturas Tico VIP Comunidade ativas que já tenham um número dedicado válido cadastrado.
- Disponível somente na execução local do Tico em Windows quando a unidade `D:\` estiver acessível.
- Indisponível no Render e no número principal.
- Em grupos, a instância também verifica se o JID do grupo atual está vinculado à assinatura comunitária.
- A playlist é identificada pela combinação da instância comunitária e da identidade canônica do usuário.
- PN/LID são unificados quando existe um vínculo de identidade validado pelo Tico.
- Cada usuário pode salvar no máximo 20 músicas por playlist.
- Uma mesma música não pode aparecer duas vezes na playlist do mesmo usuário.
- O limite não é compartilhado entre usuários.
- Os arquivos de áudio são compartilhados fisicamente entre playlists e instâncias locais quando possuem o mesmo identificador de origem; os registros pessoais continuam isolados.
- Remover uma faixa ou limpar uma playlist não apaga automaticamente o áudio compartilhado, pois outras playlists podem referenciá-lo.

## Comandos

| Comando | Comportamento |
|---|---|
| `/playlist` | Exibe diretamente todas as músicas salvas, numeradas. |
| `/playlist tocar 3` | Reproduz a terceira música. |
| `/playlist remover 3` | Remove a terceira música apenas da coleção do usuário. |
| `/playlist limpar` | Abre uma confirmação interativa e remove todas as entradas após a confirmação. |

Não existe `/playlist ver` nem `/playlist salvar`. A consulta é feita diretamente por `/playlist`; o salvamento ocorre no botão do menu `/play`.

## Integração do /play

O Native Flow do `/play` pode exibir um terceiro botão, `💾 Salvar playlist`, além das opções de MP4 e MP3. Ele só é adicionado quando:

1. O processo é uma instância secundária.
2. O armazenamento local está habilitado.
3. A assinatura comunitária correspondente está ativa e vigente.
4. O grupo atual, quando se trata de uma conversa de grupo, está vinculado àquela assinatura.

O botão carrega um token temporário de 16 caracteres associado à pesquisa e à identidade que a iniciou. A ação de salvar revalida o token, o proprietário, a assinatura, o grupo e o limite de 20 músicas. O token expira junto com a pesquisa pendente, em até 10 minutos.

Se a música já estiver na playlist, o Tico informa que ela já foi salva sem criar duplicata. Ao atingir 20 músicas, o botão informa que é preciso remover uma faixa.

## Armazenamento

- Configuração: `src/config/tico-playlist.js`.
- Modelo: `src/models/media/TicoPlaylist.js`.
- Serviço de playlist e autorização: `src/services/tico-vip-comunidade/playlist.js`.
- Armazenamento permanente de áudio: `src/services/tico-media/playlist-storage.js`.
- Raiz local dos arquivos: `D:\Media\Tico\Playlists\Audio`.
- Cada arquivo permanente usa um hash SHA-256 como nome. A gravação é feita por arquivo temporário e hard link para evitar sobrescrita concorrente.
- O áudio permanente não fica dentro de `Cache\Audio`, pois o cache possui limpeza automática por limite de tamanho.
- O catálogo de playlists usa a coleção operacional `<instanceId>__ticoplaylists` no banco secundário compartilhado. O prefixo é aplicado pela camada central de isolamento de coleções.
- Os metadados registram identificador do asset, título, artista, álbum, duração, URL de origem e data de salvamento.
- O serviço preserva arquivos ao remover ou limpar registros. Uma rotina de coleta de arquivos sem referências não faz parte desta implementação; a exclusão automática permanece desativada para proteger arquivos usados por outros usuários ou instâncias.

## Testes

Cobertura automatizada para:

- Gravação permanente fora do cache, leitura, deduplicação, IDs inválidos e limite de tamanho.
- Modelo com identidade composta por instância e usuário, máximo de 20 músicas e rejeição de duplicatas.
- Elegibilidade de assinatura e instância, armazenamento local, grupos vinculados e coleção central de assinaturas.
- Normalização canônica de PN/LID, isolamento de usuários, limite por usuário, reprodução, remoção e limpeza.
- Botão Native Flow, token de salvamento, mapeamento dos botões de confirmação e apresentação de coleções completas.

Os testes usam armazenamento temporário e modelos simulados. Não iniciam WhatsApp, QR Code, processos de bot ou conexão MongoDB real.
