# Cache local de mídia do Tico

## Localização

Todo o cache de músicas e vídeos fica fora do repositório, no disco D:

```text
D:\Media\Tico\Cache\
├── Audio\        Arquivos MP3 reutilizáveis
├── Video\        Arquivos MP4 reutilizáveis
├── Thumbnails\   Miniaturas usadas nos cartões do /play
├── Metadata\     Metadados por faixa
├── Temp\         Arquivos temporários de downloads e conversão
└── index.json    Índice de pesquisas e IDs de origem do YouTube
```

## Funcionamento

- O primeiro pedido identifica a faixa no YouTube e obtém o ID do vídeo sem baixar o áudio. Se esse ID já estiver no cache, o Tico reutiliza o MP3 guardado; caso contrário, baixa, prepara e guarda o áudio.
- A identificação por ID permite reconhecer a mesma faixa mesmo quando a pessoa escreve o artista e o título em outra ordem ou usa outra forma de pesquisa, desde que o YouTube resolva a pesquisa para o mesmo vídeo.
- Quando uma nova forma de pesquisa encontra uma faixa já guardada, ela também passa a ser associada ao mesmo registo. Assim, pesquisas futuras com esse texto podem consultar o cache directamente.
- Para uma pesquisa já conhecida, o Tico consulta primeiro o índice local e não precisa de procurar novamente no YouTube.
- Quando alguém escolhe /playmp4 pela primeira vez para uma faixa, o vídeo convertido é guardado no mesmo registo.
- Os próximos pedidos de MP4 dessa faixa usam o arquivo local, sem baixar nem converter novamente.
- Pedidos idênticos são serializados; pesquisas diferentes que resolvem para o mesmo ID também partilham o mesmo bloqueio de criação, evitando downloads duplicados.
- A cache não faz buscas preventivas nem baixa músicas por conta própria: só guarda os conteúdos que as pessoas pedem.

## Limite e limpeza

O cache tem um limite inicial de 30 GiB. Ao ultrapassá-lo, o sistema remove primeiro os itens menos utilizados recentemente. Os itens permanecem guardados enquanto houver espaço dentro do limite. Arquivos temporários órfãos são removidos após 10 minutos.

## Render

O módulo só é habilitado em Windows com o volume D: disponível e é desabilitado quando as variáveis de ambiente do Render estão presentes. Em Linux/Render, a consulta e a gravação do cache são ignoradas. O /play continua a utilizar o fluxo normal, sem a consulta extra de identificação e sem armazenamento persistente no cache.

## Observação

O Tico não persiste a mensagem bruta do WhatsApp, pois cada envio deve ser uma nova mensagem no grupo actual. Ele guarda os metadados que compõem a apresentação e recria a mensagem ao reutilizar o áudio.
