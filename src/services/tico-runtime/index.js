'use strict';

const processLifecycle = require('./process-lifecycle');
const socketEvents = require('./socket-events');
const contactEvents = require('./contact-events');
const groupParticipantsEvents = require('./group-participants-events');

module.exports = {
  ...processLifecycle,
  ...socketEvents,
  ...contactEvents,
  ...groupParticipantsEvents,
};
