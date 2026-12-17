'use strict';

module.exports = {
  antiFlood: require('./anti-flood-policy'),
  antiLink: require('./anti-link-message'),
  messageFilters: require('./message-filter-moderation'),
  moderationConsequence: require('./moderation-consequence'),
  botAccess: require('./bot-access-policy'),
  authInput: require('./auth-input'),
  cors: require('./cors'),
  otp: require('./otp'),
};
