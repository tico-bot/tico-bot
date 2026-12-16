'use strict';

const state = require('./state');
const { createCommandTextTools, FALLBACK_PREFIXES } = require('./command-text');
const groupConfigCache = require('./group-config-cache');
const { createFootballCommandDispatcher } = require('./dispatch/football');
const { createQuizCommandDispatcher } = require('./dispatch/quiz');

module.exports = {
  ...state,
  ...groupConfigCache,
  createCommandTextTools,
  createFootballCommandDispatcher,
  createQuizCommandDispatcher,
  FALLBACK_PREFIXES,
};
