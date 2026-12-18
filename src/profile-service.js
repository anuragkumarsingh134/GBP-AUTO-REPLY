import { GBP_BUSINESS_INFO_API_BASE } from './config.js';
import { parseGoogleApiError } from './google-api-errors.js';

const BUSINESS_INFO_SERVICE = 'mybusinessbusinessinformation.googleapis.com';
const READ_MASK = 'title,phoneNumbers,websiteUri,categories,regularHours,specialHours';

function todayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateObjToYmd(d) {
  if (!d || !d.year || !d.month || !d.day) return '';
  return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

function ymdToDateObj(ymd) {
  const match = typeof ymd === 'string' ? ymd.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!match) return null;
  return {
    year: Number.parseInt(match[1], 10),
    month: Number.parseInt(match[2], 10),
    day: Number.parseInt(match[3], 10),
  };
}

function timeObjToHm(t) {
  if (!t || t.hours === undefined) return '';
  const h = String(t.hours ?? 0).padStart(2, '0');
  const m = String(t.minutes ?? 0).padStart(2, '0');
  return `${h}:${m}`;
}

function hmToTimeObj(hm) {
  const match = typeof hm === 'string' ? hm.trim().match(/^(\d{1,2}):(\d{2})$/) : null;
  if (!match) return null;
  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59 || (hours === 24 && minutes > 0)) {
    return null;
  }
  return { hours, minutes };
}

function formatSpecialHoursList(rawPeriods) {
  const today = todayYmd();
  const list = Array.isArray(rawPeriods) ? rawPeriods : [];
  return list
    .map((p, index) => {
      const startDateStr = dateObjToYmd(p.startDate);
      const endDateStr = dateObjToYmd(p.endDate) || startDateStr;
      return {
        index,
        startDate: p.startDate || null,
        endDate: p.endDate || p.startDate || null,
        startDateStr,
        endDateStr,
        closed: Boolean(p.closed),
        openTimeStr: p.closed ? '' : timeObjToHm(p.openTime),
        closeTimeStr: p.closed ? '' : timeObjToHm(p.closeTime),
        openTime: p.closed ? null : (p.openTime || null),
        closeTime: p.closed ? null : (p.closeTime || null),
        isExpired: Boolean(endDateStr && endDateStr < today),
      };
    })
    .sort((a, b) => a.startDateStr.localeCompare(b.startDateStr));
}

function normalizePeriodForPatch(item) {
  const startDate = typeof item?.startDate === 'string'
    ? ymdToDateObj(item.startDate)
    : item?.startDate?.year
      ? item.startDate
      : ymdToDateObj(item?.startDateStr);

  if (!startDate) {
    throw new Error('Each special hour period requires a valid start date (YYYY-MM-DD).');
  }

  const endDate = typeof item?.endDate === 'string' && item.endDate.trim()
    ? ymdToDateObj(item.endDate)
    : item?.endDate?.year
      ? item.endDate
      : item?.endDateStr
        ? ymdToDateObj(item.endDateStr)
        : startDate;

  if (!endDate) {
    throw new Error('Invalid end date in special hour period.');
  }

  const closed = Boolean(item?.closed);
  if (closed) {
    return {
      startDate,
      endDate,
      closed: true,
    };
  }

  const openTime = typeof item?.openTime === 'string'
    ? hmToTimeObj(item.openTime)
    : item?.openTime?.hours !== undefined
      ? { hours: Number(item.openTime.hours), minutes: Number(item.openTime.minutes || 0) }
      : hmToTimeObj(item?.openTimeStr);

  const closeTime = typeof item?.closeTime === 'string'
    ? hmToTimeObj(item.closeTime)
    : item?.closeTime?.hours !== undefined
      ? { hours: Number(item.closeTime.hours), minutes: Number(item.closeTime.minutes || 0) }
      : hmToTimeObj(item?.closeTimeStr);

  if (!openTime || !closeTime) {
    throw new Error('Open special hour periods require valid openTime and closeTime (HH:MM).');
  }

  return {
    startDate,
    endDate,
    closed: false,
    openTime,
    closeTime,
  };
}

function normalizeUrlForCompare(val) {
  const trimmed = (val || '').trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).href.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

function normalizePhoneForCompare(val) {
  return (val || '').trim().replace(/[\s\-().]/g, '');
}

function normalizeTextForCompare(val) {
  return (val || '').trim().toLowerCase();
}

export function createProfileService(config, gbpService, dataStore) {
  async function fetchProfile() {
    const accessToken = await gbpService.refreshAccessToken();
    const url = new URL(`${GBP_BUSINESS_INFO_API_BASE}/locations/${config.numericLocationId}`);
    url.searchParams.set('readMask', READ_MASK);

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const parsedErr = parseGoogleApiError(
        response.status,
        data,
        BUSINESS_INFO_SERVICE,
        config.gcpProjectId
      );
      return {
        apiDisabled: parsedErr.apiDisabled,
        service: parsedErr.service || BUSINESS_INFO_SERVICE,
        projectId: config.gcpProjectId,
        activationUrl: parsedErr.activationUrl || null,
        error: parsedErr.message,
        profile: null,
      };
    }

    const specialHours = formatSpecialHoursList(data.specialHours?.specialHourPeriods);
    const liveSummary = {
      name: data.name || `locations/${config.numericLocationId}`,
      title: data.title || config.businessName,
      websiteUri: data.websiteUri || '',
      primaryPhone: data.phoneNumbers?.primaryPhone || '',
      additionalPhones: Array.isArray(data.phoneNumbers?.additionalPhones)
        ? data.phoneNumbers.additionalPhones
        : [],
      primaryCategory:
        data.categories?.primaryCategory?.displayName ||
        data.categories?.primaryCategory?.name ||
        '',
      regularHours: Array.isArray(data.regularHours?.periods) ? data.regularHours.periods : [],
      specialHours,
    };

    return {
      apiDisabled: false,
      error: null,
      profile: liveSummary,
    };
  }

  async function updateSpecialHours(periods) {
    const normalizedPeriods = (Array.isArray(periods) ? periods : []).map(normalizePeriodForPatch);
    const accessToken = await gbpService.refreshAccessToken();

    const url = new URL(`${GBP_BUSINESS_INFO_API_BASE}/locations/${config.numericLocationId}`);
    url.searchParams.set('updateMask', 'specialHours');

    const response = await fetch(url.toString(), {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        specialHours: {
          specialHourPeriods: normalizedPeriods,
        },
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const parsedErr = parseGoogleApiError(
        response.status,
        data,
        BUSINESS_INFO_SERVICE,
        config.gcpProjectId
      );
      if (parsedErr.apiDisabled) {
        return {
          ok: false,
          apiDisabled: true,
          service: parsedErr.service || BUSINESS_INFO_SERVICE,
          projectId: config.gcpProjectId,
          activationUrl: parsedErr.activationUrl,
          error: parsedErr.message,
        };
      }
      throw new Error(parsedErr.message);
    }

    const updatedSpecialHours = formatSpecialHoursList(data.specialHours?.specialHourPeriods);
    gbpService.log('INFO', `Updated special hours on GBP (${updatedSpecialHours.length} period(s)).`);

    return {
      ok: true,
      apiDisabled: false,
      specialHours: updatedSpecialHours,
    };
  }

  async function runHealthCheck() {
    gbpService.log('INFO', 'Running GBP Profile Health Check against saved baseline...');
    const baseline = await dataStore.getProfileBaseline();
    const liveResult = await fetchProfile();

    if (liveResult.apiDisabled || liveResult.error || !liveResult.profile) {
      const snapshot = {
        status: 'error',
        checkedAt: new Date().toISOString(),
        apiDisabled: Boolean(liveResult.apiDisabled),
        service: liveResult.service || BUSINESS_INFO_SERVICE,
        projectId: config.gcpProjectId,
        activationUrl: liveResult.activationUrl || null,
        error: liveResult.error || 'Unable to fetch live GBP profile.',
        diffs: [],
        liveProfile: null,
      };
      await dataStore.saveProfileHealth(snapshot);
      return { baseline, health: snapshot, profile: null };
    }

    const live = liveResult.profile;
    const diffs = [];
    let comparedFields = 0;

    if (baseline.websiteUri) {
      comparedFields += 1;
      if (normalizeUrlForCompare(baseline.websiteUri) !== normalizeUrlForCompare(live.websiteUri)) {
        diffs.push({
          field: 'websiteUri',
          label: 'Website URL',
          expected: baseline.websiteUri,
          live: live.websiteUri || '(Not set on Google)',
        });
      }
    }

    if (baseline.primaryPhone) {
      comparedFields += 1;
      if (normalizePhoneForCompare(baseline.primaryPhone) !== normalizePhoneForCompare(live.primaryPhone)) {
        diffs.push({
          field: 'primaryPhone',
          label: 'Primary Phone',
          expected: baseline.primaryPhone,
          live: live.primaryPhone || '(Not set on Google)',
        });
      }
    }

    if (baseline.primaryCategory) {
      comparedFields += 1;
      if (normalizeTextForCompare(baseline.primaryCategory) !== normalizeTextForCompare(live.primaryCategory)) {
        diffs.push({
          field: 'primaryCategory',
          label: 'Primary Category',
          expected: baseline.primaryCategory,
          live: live.primaryCategory || '(Not set on Google)',
        });
      }
    }

    const status = comparedFields === 0
      ? 'unconfigured'
      : diffs.length === 0
        ? 'match'
        : 'mismatch';

    const snapshot = {
      status,
      checkedAt: new Date().toISOString(),
      apiDisabled: false,
      error: null,
      diffs,
      liveProfile: live,
    };

    await dataStore.saveProfileHealth(snapshot);

    if (status === 'mismatch') {
      gbpService.log('WARN', '[PROFILE_HEALTH_ALERT] Live GBP listing differs from baseline!', diffs);
    } else if (status === 'match') {
      gbpService.log('INFO', 'Profile Health Check passed — live GBP listing matches saved baseline.');
    }

    return { baseline, health: snapshot, profile: live };
  }

  async function getOverview({ refreshProfile = false } = {}) {
    const [baseline, health] = await Promise.all([
      dataStore.getProfileBaseline(),
      dataStore.getProfileHealth(),
    ]);

    let profileResult = null;
    if (refreshProfile || !health.liveProfile) {
      profileResult = await fetchProfile();
    }

    return {
      baseline,
      health,
      profile: profileResult?.profile || health.liveProfile || null,
      apiDisabled: Boolean(profileResult?.apiDisabled ?? health.apiDisabled),
      service: profileResult?.service || health.service || BUSINESS_INFO_SERVICE,
      projectId: config.gcpProjectId,
      activationUrl: profileResult?.activationUrl || health.activationUrl || null,
      error: profileResult?.error ?? health.error ?? null,
    };
  }

  async function saveBaseline(input) {
    const saved = await dataStore.saveProfileBaseline(input);
    gbpService.log('INFO', 'Saved GBP profile baseline values.', saved);
    return saved;
  }

  return {
    fetchProfile,
    updateSpecialHours,
    runHealthCheck,
    getOverview,
    saveBaseline,
  };
}
