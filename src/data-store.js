import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_SETTINGS = {
  holdFourStarComplaints: true,
};

const DEFAULT_BASELINE = {
  websiteUri: 'https://newgkcollections.com/',
  primaryPhone: '',
  primaryCategory: '',
  updatedAt: null,
};

const DEFAULT_ANALYTICS_CACHE = {
  metricsByDays: {},
  keywords: null,
};

const DEFAULT_HEALTH_SNAPSHOT = {
  status: 'unconfigured',
  checkedAt: null,
  diffs: [],
  liveProfile: null,
  error: null,
  apiDisabled: false,
};

export function createDataStore(dataDir) {
  const files = {
    settings: path.join(dataDir, 'settings.json'),
    recentReplies: path.join(dataDir, 'recent-replies.json'),
    pendingApprovals: path.join(dataDir, 'pending-approvals.json'),
    analyticsCache: path.join(dataDir, 'analytics-cache.json'),
    profileBaseline: path.join(dataDir, 'profile-baseline.json'),
    profileHealth: path.join(dataDir, 'profile-health.json'),
  };

  async function ensureDir() {
    await fs.mkdir(dataDir, { recursive: true });
  }

  async function readJson(filePath, fallback) {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return structuredClone(fallback);
      }
      throw err;
    }
  }

  async function writeJson(filePath, data) {
    await ensureDir();
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const json = JSON.stringify(data, null, 2);
    await fs.writeFile(tmpPath, json, 'utf8');
    try {
      await fs.rename(tmpPath, filePath);
    } catch {
      await fs.writeFile(filePath, json, 'utf8');
      await fs.rm(tmpPath, { force: true }).catch(() => {});
    }
  }

  async function getSettings() {
    const loaded = await readJson(files.settings, DEFAULT_SETTINGS);
    return {
      ...DEFAULT_SETTINGS,
      ...loaded,
      holdFourStarComplaints: loaded?.holdFourStarComplaints !== false,
    };
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = {
      ...current,
      ...partial,
      holdFourStarComplaints: (partial?.holdFourStarComplaints ?? current.holdFourStarComplaints) !== false,
    };
    await writeJson(files.settings, next);
    return next;
  }

  async function getRecentReplies() {
    const list = await readJson(files.recentReplies, []);
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.trim()) : [];
  }

  async function addRecentReply(replyText) {
    const clean = typeof replyText === 'string' ? replyText.trim() : '';
    if (!clean) return getRecentReplies();
    const list = await getRecentReplies();
    const next = [clean, ...list.filter((x) => x !== clean)].slice(0, 10);
    await writeJson(files.recentReplies, next);
    return next;
  }

  async function getPendingApprovals() {
    const list = await readJson(files.pendingApprovals, []);
    return Array.isArray(list) ? list : [];
  }

  async function savePendingApprovals(list) {
    await writeJson(files.pendingApprovals, Array.isArray(list) ? list : []);
    return list;
  }

  async function getAnalyticsCache() {
    const cache = await readJson(files.analyticsCache, DEFAULT_ANALYTICS_CACHE);
    return {
      metricsByDays: cache?.metricsByDays && typeof cache.metricsByDays === 'object' ? cache.metricsByDays : {},
      keywords: cache?.keywords ?? null,
    };
  }

  async function saveAnalyticsCache(cache) {
    await writeJson(files.analyticsCache, cache);
    return cache;
  }

  async function getProfileBaseline() {
    const baseline = await readJson(files.profileBaseline, DEFAULT_BASELINE);
    return {
      ...DEFAULT_BASELINE,
      ...baseline,
    };
  }

  async function saveProfileBaseline(baseline) {
    const next = {
      websiteUri: typeof baseline?.websiteUri === 'string' ? baseline.websiteUri.trim() : '',
      primaryPhone: typeof baseline?.primaryPhone === 'string' ? baseline.primaryPhone.trim() : '',
      primaryCategory: typeof baseline?.primaryCategory === 'string' ? baseline.primaryCategory.trim() : '',
      updatedAt: new Date().toISOString(),
    };
    await writeJson(files.profileBaseline, next);
    return next;
  }

  async function getProfileHealth() {
    const snapshot = await readJson(files.profileHealth, DEFAULT_HEALTH_SNAPSHOT);
    return {
      ...DEFAULT_HEALTH_SNAPSHOT,
      ...snapshot,
    };
  }

  async function saveProfileHealth(snapshot) {
    await writeJson(files.profileHealth, snapshot);
    return snapshot;
  }

  return {
    dataDir,
    ensureDir,
    getSettings,
    saveSettings,
    getRecentReplies,
    addRecentReply,
    getPendingApprovals,
    savePendingApprovals,
    getAnalyticsCache,
    saveAnalyticsCache,
    getProfileBaseline,
    saveProfileBaseline,
    getProfileHealth,
    saveProfileHealth,
  };
}
