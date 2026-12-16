'use strict';

const formatting = require('./formatting');
const socket = require('./socket');
const commands = require('./interactive-commands');
const upsert = require('./upsert-policy');
const nativeFlow = require('./native-flow');

module.exports = {
  ...formatting,
  ...socket,
  ...commands,
  ...upsert,
  ...nativeFlow,
  extractPlayInteractiveCommand: commands.extractInteractiveCommand,
  shouldProcessPlayInteractiveUpsert: upsert.shouldProcessInteractiveUpsert,
};
