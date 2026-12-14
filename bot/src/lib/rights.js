'use strict';

const db = require('./database');

/**
 * Gestionnaire central des droits commerciaux (esquisse, sans facturation active).
 * Source de vérité backend: plan, expiration, modules, quotas/crédits IA.
 * L'UI Android ne doit jamais s'accorder un droit Premium.
 */

const PLANS = Object.freeze({
  FREE: 'FREE',
  PRO_GROUP: 'PRO_GROUP',
  BUSINESS: 'BUSINESS'
});

const PLAN_RANK = Object.freeze({
  [PLANS.FREE]: 0,
  [PLANS.PRO_GROUP]: 1,
  [PLANS.BUSINESS]: 2
});

// Modules/fonctionnalités ciblés (extensible). Aucun paiement réel activé ici.
const FEATURES = Object.freeze({
  CORE_COMMANDS: { id: 'core.commands', minPlan: PLANS.FREE, label: 'Commandes générales' },
  GROUP_ALLOWLIST: { id: 'core.group_allowlist', minPlan: PLANS.FREE, label: 'Sélection groupes autorisés' },
  PROTECTIONS_BASIC: { id: 'protection.basic', minPlan: PLANS.FREE, label: 'Protections élémentaires' },
  PROTECTIONS_ADVANCED: { id: 'protection.advanced', minPlan: PLANS.PRO_GROUP, label: 'Protections avancées' },
  AUTOMATIONS: { id: 'automation.advanced', minPlan: PLANS.PRO_GROUP, label: 'Automatisations avancées' },
  STATS_ADVANCED: { id: 'stats.advanced', minPlan: PLANS.PRO_GROUP, label: 'Statistiques détaillées' },
  MOD_LOGS: { id: 'moderation.logs', minPlan: PLANS.PRO_GROUP, label: 'Journaux de modération' },
  AI_ADVANCED: { id: 'ai.advanced', minPlan: PLANS.BUSINESS, label: 'Assistant IA avancé' },
  REPORTS_EXPORT: { id: 'reports.export', minPlan: PLANS.BUSINESS, label: 'Rapports exportables' }
});

function normalizePlan(plan) {
  const p = String(plan || '').toUpperCase().trim();
  return PLANS[p] ? PLANS[p] : PLANS.FREE;
}

function getRights(sessionId) {
  const key = sessionId ? `rights_${sessionId}` : 'rights_global';
  const raw = db.getSetting(key, {}) || {};
  const plan = normalizePlan(raw.plan);
  const expiresAt = raw.expiresAt ? Number(raw.expiresAt) : null;
  const modules = Array.isArray(raw.modules) ? raw.modules.map(String) : [];
  const aiCredits = Number.isFinite(Number(raw.aiCredits)) ? Math.max(0, Number(raw.aiCredits)) : 0;
  const quotas = (raw.quotas && typeof raw.quotas === 'object') ? raw.quotas : {};
  return {
    plan,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
    modules,
    aiCredits,
    quotas,
    billingEnabled: false // Paiements réels non activés
  };
}

function setRights(sessionId, patch) {
  const key = sessionId ? `rights_${sessionId}` : 'rights_global';
  const current = getRights(sessionId);
  const next = {
    ...current,
    ...patch,
    plan: normalizePlan((patch && patch.plan) || current.plan),
    expiresAt: (patch && Object.prototype.hasOwnProperty.call(patch, 'expiresAt'))
      ? (patch.expiresAt ? Number(patch.expiresAt) : null)
      : current.expiresAt,
    modules: Array.isArray(patch && patch.modules) ? patch.modules.map(String) : current.modules,
    aiCredits: Number.isFinite(Number(patch && patch.aiCredits)) ? Math.max(0, Number(patch.aiCredits)) : current.aiCredits,
    quotas: (patch && patch.quotas && typeof patch.quotas === 'object') ? patch.quotas : current.quotas
  };
  // Sécurité: ne jamais activer la facturation via ce chemin
  next.billingEnabled = false;
  db.setSetting(key, next);
  return getRights(sessionId);
}

function isPlanActive(rights) {
  const r = rights || getRights();
  if (!r.expiresAt) return true; // FREE ou plan sans expiration définie (pas de facturation active)
  return Date.now() < Number(r.expiresAt);
}

function effectivePlan(rights) {
  const r = rights || getRights();
  return isPlanActive(r) ? normalizePlan(r.plan) : PLANS.FREE;
}

function isFeatureAllowed(featureId, sessionId) {
  const rights = getRights(sessionId);
  const plan = effectivePlan(rights);
  const feature = Object.values(FEATURES).find(f => f.id === featureId);
  if (!feature) {
    // Par défaut: autorisé (évite de casser l'existant). Les modules Premium doivent être déclarés explicitement.
    return { allowed: true, reason: 'undeclared_feature', plan, rights };
  }
  const allowedByPlan = PLAN_RANK[plan] >= PLAN_RANK[feature.minPlan];
  if (!allowedByPlan) {
    return { allowed: false, reason: 'plan_required', requiredPlan: feature.minPlan, plan, feature, rights };
  }
  if (feature.id === FEATURES.AI_ADVANCED.id) {
    // IA avancée: plan OK mais consommation maîtrisée (crédits/quota/clé perso à implémenter)
    const hasCredits = Number(rights.aiCredits) > 0;
    const hasQuota = rights.quotas && Number(rights.quotas.aiRemaining) > 0;
    const hasPersonalKey = !!rights.quotas?.hasPersonalApiKey;
    if (!hasCredits && !hasQuota && !hasPersonalKey) {
      return { allowed: false, reason: 'ai_quota_required', plan, feature, rights };
    }
  }
  return { allowed: true, reason: 'ok', plan, feature, rights };
}

function checkGroupModuleAccess({ sessionId, jid, moduleId, groupAllowedGlobally, moduleEnabled, botHasPermission }) {
  const rights = getRights(sessionId);
  const featureCheck = isFeatureAllowed(moduleId, sessionId);
  if (!sessionId) return { allowed: false, reason: 'session_missing', rights };
  if (!groupAllowedGlobally) return { allowed: false, reason: 'group_not_globally_allowed', rights };
  if (!moduleEnabled) return { allowed: false, reason: 'module_disabled', rights };
  if (!featureCheck.allowed) return { allowed: false, reason: featureCheck.reason, requiredPlan: featureCheck.requiredPlan, rights };
  if (botHasPermission === false) return { allowed: false, reason: 'bot_permission_missing', rights };
  return { allowed: true, reason: 'ok', rights };
}

function getPublicStatus(sessionId) {
  const rights = getRights(sessionId);
  return {
    plan: effectivePlan(rights),
    rawPlan: rights.plan,
    expiresAt: rights.expiresAt,
    active: isPlanActive(rights),
    modules: rights.modules,
    aiCredits: rights.aiCredits,
    quotas: rights.quotas,
    billingEnabled: false,
    paymentsActivated: false
  };
}

module.exports = {
  PLANS,
  FEATURES,
  getRights,
  setRights,
  isPlanActive,
  effectivePlan,
  isFeatureAllowed,
  checkGroupModuleAccess,
  getPublicStatus
};
