# Testes do Tico Bot

Os testes do bot principal ficam separados do código de produção em tests/.
A árvore espelha os domínios de src/ para manter os grupos próximos por responsabilidade.

- tests/handlers/: comandos e fluxos do WhatsApp.
- tests/models/: modelos e persistência.
- tests/routes/: API HTTP e rotas internas.
- tests/services/: serviços centrais; inclui os testes dos eventos do Tico Runtime, os dispatchers de domínio do Tico Router, o Tico Queue e o Tico Scheduler.
- tests/utils/: políticas e utilitários.
- Os testes da API auxiliar permanecem em functions/, junto do pacote independente.

Execute a suite do bot a partir da raiz com npm test. Os scripts npm run test:... continuam disponíveis.
