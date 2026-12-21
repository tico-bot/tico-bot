'use strict';

const MAX_HTML_BYTES = 512 * 1024;
const DEFAULT_WIDTH = 1080;
const DEFAULT_VIEWPORT_HEIGHT = 480;
const DEFAULT_MAX_HEIGHT = 2400;

function validarDimensao(value, fallback, min, max, label) {
  const dimension = value == null ? fallback : Number(value);
  if (!Number.isInteger(dimension) || dimension < min || dimension > max) {
    throw new RangeError(label + ' deve ser um número inteiro entre ' + min + ' e ' + max + '.');
  }
  return dimension;
}

function prepararDocumentoHtml(html) {
  if (/<html(?:\s|>)/iu.test(html)) return html;
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"></head><body>' +
    html + '</body></html>';
}

function createHtmlImageRenderer({
  chromium: injectedChromium = null,
  maxConcurrentRenders = 2,
  logger = console,
} = {}) {
  let browserPromise = null;
  let activeRenders = 0;
  const waitingRenders = [];

  async function adquirirVaga() {
    if (activeRenders < maxConcurrentRenders) {
      activeRenders += 1;
      return;
    }
    await new Promise(resolve => waitingRenders.push(resolve));
  }

  function liberarVaga() {
    const next = waitingRenders.shift();
    if (next) next();
    else activeRenders = Math.max(0, activeRenders - 1);
  }

  async function obterBrowser() {
    if (!browserPromise) {
      browserPromise = Promise.resolve()
        .then(() => injectedChromium || require('playwright').chromium)
        .then(chromium => chromium.launch({
          headless: true,
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
          ],
        }))
        .catch(error => {
          browserPromise = null;
          throw new Error(
            'Não foi possível iniciar o Chromium do renderizador HTML. ' +
            'Instale o navegador com "npx playwright install chromium".',
            { cause: error },
          );
        });
    }
    return browserPromise;
  }

  async function renderHtmlToImage(html, options = {}) {
    if (typeof html !== 'string' || !html.trim()) {
      throw new TypeError('O HTML da imagem deve ser um texto não vazio.');
    }
    if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
      throw new RangeError('O HTML excede o limite de 512 KiB.');
    }

    const width = validarDimensao(options.width, DEFAULT_WIDTH, 320, 1600, 'A largura');
    const maxHeight = validarDimensao(options.maxHeight, DEFAULT_MAX_HEIGHT, 320, 2400, 'A altura máxima');
    const viewportHeight = Math.min(
      maxHeight,
      validarDimensao(options.viewportHeight, DEFAULT_VIEWPORT_HEIGHT, 320, 2400, 'A altura inicial'),
    );
    const timeout = validarDimensao(options.timeoutMs, 10000, 1000, 30000, 'O tempo limite');

    await adquirirVaga();
    let context = null;
    try {
      const browser = await obterBrowser();
      context = await browser.newContext({
        viewport: { width, height: viewportHeight },
        deviceScaleFactor: 1,
        javaScriptEnabled: false,
        acceptDownloads: false,
      });

      const page = await context.newPage();
      await page.route('**/*', route => {
        const requestUrl = route.request().url();
        if (/^(?:data|blob|about):/iu.test(requestUrl)) return route.continue();
        return route.abort();
      });

      await page.setContent(prepararDocumentoHtml(html), {
        waitUntil: 'load',
        timeout,
      });
      await page.evaluate(async () => {
        if (document.fonts?.ready) await document.fonts.ready;
      });

      const measuredHeight = await page.evaluate(() => Math.max(
        document.documentElement?.scrollHeight || 0,
        document.body?.scrollHeight || 0,
        document.documentElement?.offsetHeight || 0,
        document.body?.offsetHeight || 0,
      ));
      const height = Math.max(1, Math.min(maxHeight, Math.ceil(Number(measuredHeight) || viewportHeight)));
      await page.setViewportSize({ width, height });

      const image = await page.screenshot({
        type: 'png',
        fullPage: false,
        animations: 'disabled',
        timeout,
      });
      if (!Buffer.isBuffer(image) || image.length === 0) {
        throw new TypeError('O Chromium não devolveu uma imagem PNG válida.');
      }
      return image;
    } catch (error) {
      logger?.error?.('[HtmlImageRenderer] Falha ao renderizar HTML:', error?.message || error);
      throw error;
    } finally {
      if (context) await context.close().catch(() => {});
      liberarVaga();
    }
  }

  async function close() {
    const pending = browserPromise;
    browserPromise = null;
    if (!pending) return;
    const browser = await pending.catch(() => null);
    if (browser && typeof browser.close === 'function') await browser.close();
  }

  return { renderHtmlToImage, close };
}

const renderer = createHtmlImageRenderer();

module.exports = {
  MAX_HTML_BYTES,
  createHtmlImageRenderer,
  renderHtmlToImage: (...args) => renderer.renderHtmlToImage(...args),
  closeHtmlImageRenderer: () => renderer.close(),
};
