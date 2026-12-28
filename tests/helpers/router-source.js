'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Inclui somente módulos de despacho ligados ao roteador público.
const root = path.resolve(__dirname, '../../src');
const router = fs.readFileSync(path.join(root, 'router.js'), 'utf8');
const services = fs.readFileSync(path.join(root, 'services/tico-router/index.js'), 'utf8');
const modules = [...(router + '\n' + services).matchAll(/require\('\.\/(?:services\/tico-router\/)?dispatch\/([\w-]+)'\)/g)];
module.exports = [router, ...modules.map(([, name]) =>
  fs.readFileSync(path.join(root, 'services/tico-router/dispatch', name + '.js'), 'utf8')
)].join('\n');
