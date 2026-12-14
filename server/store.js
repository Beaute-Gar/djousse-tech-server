'use strict';
/*
 * Persistance JSON atomique : emplacements (slots) et licence du serveur.
 * Tout vit sous DATA_DIR, donc sous /home/container sur Solare.
 */
const fs = require('fs');
const path = require('path');
const { newId, newToken, hashToken } = require('./auth');

class Store {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.dir = path.join(dataDir, 'server');
    this.slotsFile = path.join(this.dir, 'slots.json');
    this.licenceFile = path.join(this.dir, 'licence.json');
    this.ensureDir();
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  readJson(file, fallback) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed === null || typeof parsed !== 'object' ? fallback : parsed;
    } catch {
      return fallback;
    }
  }

  writeJsonAtomic(file, data) {
    this.ensureDir();
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  slots() {
    const data = this.readJson(this.slotsFile, { slots: [] });
    return Array.isArray(data.slots) ? data.slots : [];
  }

  saveSlots(slots) {
    this.writeJsonAtomic(this.slotsFile, { slots, updatedAt: new Date().toISOString() });
  }

  getSlot(id) {
    return this.slots().find((slot) => slot.id === id) || null;
  }

  findByTokenHash(tokenHash) {
    if (!tokenHash) return null;
    return this.slots().find((slot) => slot.tokenHash === tokenHash) || null;
  }

  activeSlots() {
    return this.slots().filter((slot) => !slot.revokedAt);
  }

  createSlot({ name, deviceId }) {
    const token = newToken();
    const cleanName = String(name || '').trim().slice(0, 60) || 'Emplacement';
    const cleanDevice = String(deviceId || '').trim().slice(0, 120);
    const slots = this.slots();

    /* Réactivation du même appareil : on réutilise l'emplacement et on
     * renouvelle le jeton (pas de doublon, pas de perte de session). */
    if (cleanDevice) {
      const existing = slots.find((slot) => slot.deviceId === cleanDevice && !slot.revokedAt);
      if (existing) {
        existing.tokenHash = hashToken(token);
        existing.name = cleanName || existing.name;
        existing.lastSeenAt = new Date().toISOString();
        this.saveSlots(slots);
        return { slot: existing, token };
      }
    }

    const slot = {
      id: newId('slot'),
      name: cleanName,
      deviceId: cleanDevice || null,
      tokenHash: hashToken(token),
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
      revokedAt: null,
      whatsapp: 'disconnected',
      pairing: null
    };
    slots.push(slot);
    this.saveSlots(slots);
    return { slot, token };
  }

  touchSlot(id, fields) {
    const slots = this.slots();
    const slot = slots.find((item) => item.id === id);
    if (!slot) return null;
    Object.assign(slot, fields || {});
    this.saveSlots(slots);
    return slot;
  }

  revokeSlot(id) {
    return this.touchSlot(id, { revokedAt: new Date().toISOString() });
  }

  removeSlot(id) {
    const slots = this.slots();
    const next = slots.filter((slot) => slot.id !== id);
    if (next.length === slots.length) return false;
    this.saveSlots(next);
    return true;
  }

  /* Licence globale : le hash stocké prime sur la variable d'environnement. */
  getLicenceHash() {
    const data = this.readJson(this.licenceFile, null);
    if (data && typeof data.hash === 'string' && data.hash.startsWith('scrypt$')) return data.hash;
    return '';
  }

  setLicenceHash(hash) {
    this.writeJsonAtomic(this.licenceFile, {
      hash,
      updatedAt: new Date().toISOString()
    });
  }

  publicSlot(slot) {
    if (!slot) return null;
    return {
      slotId: slot.id,
      name: slot.name,
      createdAt: slot.createdAt,
      lastSeenAt: slot.lastSeenAt,
      revoked: Boolean(slot.revokedAt),
      whatsapp: slot.whatsapp || 'disconnected',
      pairing: slot.pairing || null
    };
  }

  userDir(slotId) {
    return path.join(this.dataDir, 'users', slotId);
  }

  readUserConfig(slotId) {
    return this.readJson(path.join(this.userDir(slotId), 'config.json'), {});
  }

  writeUserConfig(slotId, patch) {
    const file = path.join(this.userDir(slotId), 'config.json');
    const current = this.readJson(file, {});
    const next = { ...current, ...(patch || {}), updatedAt: new Date().toISOString() };
    fs.mkdirSync(this.userDir(slotId), { recursive: true });
    this.writeJsonAtomic(file, next);
    return next;
  }
}

module.exports = { Store };
