'use strict';
const model = require('../../src/models/groups/GroupModeration');
function createMemoryModel() {
  const docs = new Map();
  return {
    docs,
    findOne({ group }) { return { lean: async () => structuredClone(docs.get(group) || null) }; },
    async updateOne(filter, update, options) {
      const current = docs.get(filter.group);
      if (current && current.revision !== filter.revision) {
        if (options.upsert) throw Object.assign(new Error('Duplicate group'), { code: 11000 });
        return { modifiedCount: 0 };
      }
      docs.set(filter.group, structuredClone(update.$set));
      return current ? { modifiedCount: 1 } : { upsertedCount: 1 };
    },
  };
}
function install() {
  const memory = createMemoryModel();
  model.findOne = memory.findOne;
  model.updateOne = memory.updateOne;
  return memory;
}
module.exports = { createMemoryModel, install };
