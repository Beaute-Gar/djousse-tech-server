'use strict';

const groupMetaCache = new Map();
const TTL = 300_000;

const digits = (value) => String(value == null ? '' : value)
  .split('@')[0].split(':')[0].replace(/\D/g, '');

const getGroupMeta = async (sock, jid) => {
  const now = Date.now();
  const cached = groupMetaCache.get(jid);
  if (cached && now - cached.time < TTL) return cached.data;
  try {
    const meta = await sock.groupMetadata(jid);
    groupMetaCache.set(jid, { data: meta, time: now });
    return meta;
  } catch (e) {
    return null;
  }
};

/**
 * Verifie le statut d'administrateur depuis les metadonnees REELLES du groupe.
 * Les identifiants peuvent etre fournis sous forme PN, LID ou JID avec suffixe
 * :device ; on compare donc toujours les chiffres normalises.
 */
const isAdminOf = (meta, ids) => {
  if (!meta || !Array.isArray(meta.participants)) return false;
  const wanted = new Set((ids || []).map(digits).filter(Boolean));
  if (!wanted.size) return false;

  return meta.participants.some((p) => {
    if (p.admin !== 'admin' && p.admin !== 'superadmin') return false;
    const candidates = [p.id, p.jid, p.lid, p.phoneNumber, p.pn];
    return candidates.some((id) => wanted.has(digits(id)));
  });
};

const bindInvalidation = (sock) => {
  // La validite du cache est geree par le TTL ci-dessus.
};

module.exports = { getGroupMeta, bindInvalidation, isAdminOf };
