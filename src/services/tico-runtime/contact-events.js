'use strict';

function registerContactEvents(sock, { contactNames, getParticipantJids } = {}) {
  if (!sock?.ev?.on || typeof sock.ev.off !== 'function') {
    throw new TypeError('O socket precisa disponibilizar ev.on() e ev.off().');
  }
  if (!contactNames || typeof contactNames !== 'object') {
    throw new TypeError('contactNames precisa ser um objecto partilhado.');
  }
  if (typeof getParticipantJids !== 'function') {
    throw new TypeError('getParticipantJids precisa ser uma função.');
  }

  const updateContactCache = contact => {
    const name = contact?.name || contact?.notify || contact?.verifiedName;
    if (typeof name !== 'string' || !name.trim()) return;

    const ids = getParticipantJids(contact);
    for (const id of ids) contactNames[id] = name.trim();
  };

  const handleUpsert = contacts => {
    for (const contact of contacts) updateContactCache(contact);
  };
  const handleUpdate = contacts => {
    for (const contact of contacts) updateContactCache(contact);
  };

  sock.ev.on('contacts.upsert', handleUpsert);
  sock.ev.on('contacts.update', handleUpdate);

  let disposed = false;
  return () => {
    if (disposed) return false;
    disposed = true;
    sock.ev.off('contacts.upsert', handleUpsert);
    sock.ev.off('contacts.update', handleUpdate);
    return true;
  };
}

module.exports = {
  registerContactEvents,
};
