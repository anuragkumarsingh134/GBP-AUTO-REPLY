import { GBP_PERFORMANCE_API_BASE } from './config.js';
import { parseGoogleApiError } from './google-api-errors.js';

const PERFORMANCE_SERVICE = 'businessprofileperformance.googleapis.com';

const DAILY_METRICS = [
  'CALL_CLICKS',
  'WEBSITE_CLICKS',
  'BUSINESS_DIRECTION_REQUESTS',
  'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
];

function toDateObj(date) {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function formatDateKey(dateObj) {
  const y = String(dateObj.year).padStart(4, '0');
  const m = String(dateObj.month).padStart(2, '0');
  const d = String(dateObj.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addUtcDays(baseDate, deltaDays) {
  const copy = new Date(baseDate.getTime());
  copy.setUTCDate(copy.getUTCDate() + deltaDays);
  return copy;
}

function subtractMonths(baseDate, monthsAgo) {
  const y = baseDate.getUTCFullYear();
  const m = baseDate.getUTCMonth(); // 0-11
  const d = new Date(Date.UTC(y, m - monthsAgo, 1));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
  };
}

function computeDelta(current, previous) {
  if (previous === 0) {
    return current > 0 ? null : 0;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function summarizeBucket(rows) {
  return rows.reduce(
    (acc, row) => {
      acc.totalImpressions += row.totalImpressions;
      acc.calls += row.calls;
      acc.websiteClicks += row.websiteClicks;
      acc.directions += row.directions;
      acc.mapsImpressions += row.mapsImpressions;
      acc.searchImpressions += row.searchImpressions;
      return acc;
    },
    {
      totalImpressions: 0,
      calls: 0,
      websiteClicks: 0,
      directions: 0,
      mapsImpressions: 0,
      searchImpressions: 0,
    }
  );
}

export function createAnalyticsService(config, gbpService, dataStore) {
  async function fetchMultiDailyMetrics(days) {
    const validDays = days === 90 ? 90 : 30;
    const accessToken = await gbpService.refreshAccessToken();

    const now = new Date();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const endDate = addUtcDays(todayUtc, -1); // yesterday
    const currentStart = addUtcDays(endDate, -(validDays - 1));
    const previousStart = addUtcDays(currentStart, -validDays);

    const startObj = toDateObj(previousStart);
    const endObj = toDateObj(endDate);

    const url = new URL(
      `${GBP_PERFORMANCE_API_BASE}/locations/${config.numericLocationId}:fetchMultiDailyMetricsTimeSeries`
    );
    for (const metric of DAILY_METRICS) {
      url.searchParams.append('dailyMetrics', metric);
    }
    url.searchParams.set('dailyRange.startDate.year', String(startObj.year));
    url.searchParams.set('dailyRange.startDate.month', String(startObj.month));
    url.searchParams.set('dailyRange.startDate.day', String(startObj.day));
    url.searchParams.set('dailyRange.endDate.year', String(endObj.year));
    url.searchParams.set('dailyRange.endDate.month', String(endObj.month));
    url.searchParams.set('dailyRange.endDate.day', String(endObj.day));

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const parsedErr = parseGoogleApiError(
        response.status,
        data,
        PERFORMANCE_SERVICE,
        config.gcpProjectId
      );
      return {
        days: validDays,
        fetchedAt: new Date().toISOString(),
        apiDisabled: parsedErr.apiDisabled,
        service: parsedErr.service || PERFORMANCE_SERVICE,
        projectId: config.gcpProjectId,
        activationUrl: parsedErr.activationUrl || null,
        error: parsedErr.message,
        kpis: null,
        series: [],
      };
    }

    const byDate = new Map();
    const groups = Array.isArray(data.multiDailyMetricTimeSeries)
      ? data.multiDailyMetricTimeSeries
      : [];

    for (const group of groups) {
      const metricList = Array.isArray(group.dailyMetricTimeSeries)
        ? group.dailyMetricTimeSeries
        : [];
      for (const item of metricList) {
        const metricName = item.dailyMetric;
        const datedValues = Array.isArray(item.timeSeries?.datedValues)
          ? item.timeSeries.datedValues
          : [];

        for (const dv of datedValues) {
          if (!dv?.date) continue;
          const dateKey = formatDateKey(dv.date);
          if (!byDate.has(dateKey)) {
            byDate.set(dateKey, {
              date: dateKey,
              calls: 0,
              websiteClicks: 0,
              directions: 0,
              mapsImpressions: 0,
              searchImpressions: 0,
              totalImpressions: 0,
            });
          }
          const row = byDate.get(dateKey);
          const val = Number(dv.value || 0);
          if (metricName === 'CALL_CLICKS') row.calls += val;
          else if (metricName === 'WEBSITE_CLICKS') row.websiteClicks += val;
          else if (metricName === 'BUSINESS_DIRECTION_REQUESTS') row.directions += val;
          else if (
            metricName === 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS' ||
            metricName === 'BUSINESS_IMPRESSIONS_MOBILE_MAPS'
          ) {
            row.mapsImpressions += val;
            row.totalImpressions += val;
          } else if (
            metricName === 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH' ||
            metricName === 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'
          ) {
            row.searchImpressions += val;
            row.totalImpressions += val;
          }
        }
      }
    }

    const currentStartKey = formatDateKey(toDateObj(currentStart));
    const sortedRows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const previousRows = sortedRows.filter((r) => r.date < currentStartKey);
    const currentRows = sortedRows.filter((r) => r.date >= currentStartKey);

    const curr = summarizeBucket(currentRows);
    const prev = summarizeBucket(previousRows);

    return {
      days: validDays,
      fetchedAt: new Date().toISOString(),
      rangeStart: currentStartKey,
      rangeEnd: formatDateKey(endObj),
      apiDisabled: false,
      error: null,
      kpis: {
        totalImpressions: {
          current: curr.totalImpressions,
          previous: prev.totalImpressions,
          deltaPct: computeDelta(curr.totalImpressions, prev.totalImpressions),
        },
        calls: {
          current: curr.calls,
          previous: prev.calls,
          deltaPct: computeDelta(curr.calls, prev.calls),
        },
        websiteClicks: {
          current: curr.websiteClicks,
          previous: prev.websiteClicks,
          deltaPct: computeDelta(curr.websiteClicks, prev.websiteClicks),
        },
        directions: {
          current: curr.directions,
          previous: prev.directions,
          deltaPct: computeDelta(curr.directions, prev.directions),
        },
      },
      series: currentRows,
    };
  }

  async function fetchKeywordsForMonth(accessToken, monthObj) {
    const items = [];
    let pageToken = null;

    do {
      const url = new URL(
        `${GBP_PERFORMANCE_API_BASE}/locations/${config.numericLocationId}/searchkeywords/impressions/monthly`
      );
      url.searchParams.set('monthlyRange.startMonth.year', String(monthObj.year));
      url.searchParams.set('monthlyRange.startMonth.month', String(monthObj.month));
      url.searchParams.set('monthlyRange.endMonth.year', String(monthObj.year));
      url.searchParams.set('monthlyRange.endMonth.month', String(monthObj.month));
      url.searchParams.set('pageSize', '100');
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const parsedErr = parseGoogleApiError(
          response.status,
          data,
          PERFORMANCE_SERVICE,
          config.gcpProjectId
        );
        return {
          apiDisabled: parsedErr.apiDisabled,
          service: parsedErr.service || PERFORMANCE_SERVICE,
          projectId: config.gcpProjectId,
          activationUrl: parsedErr.activationUrl || null,
          error: parsedErr.message,
          keywords: [],
        };
      }

      const rawCounts = Array.isArray(data.searchKeywordsCounts)
        ? data.searchKeywordsCounts
        : [];
      for (const entry of rawCounts) {
        const keyword = entry?.searchKeyword?.trim();
        if (!keyword) continue;
        const iv = entry.insightsValue || {};
        const hasExact = iv.value !== undefined && iv.value !== null;
        const impressions = hasExact ? Number(iv.value) : Number(iv.threshold || 0);
        items.push({
          keyword,
          impressions: Number.isFinite(impressions) ? impressions : 0,
          isThreshold: !hasExact && iv.threshold !== undefined,
        });
      }

      pageToken = data.nextPageToken || null;
    } while (pageToken);

    items.sort((a, b) => {
      if (b.impressions !== a.impressions) return b.impressions - a.impressions;
      if (a.isThreshold !== b.isThreshold) return a.isThreshold ? 1 : -1;
      return a.keyword.localeCompare(b.keyword);
    });

    return {
      apiDisabled: false,
      error: null,
      keywords: items,
    };
  }

  async function fetchLatestKeywords() {
    const accessToken = await gbpService.refreshAccessToken();
    const now = new Date();

    // Check most recent completed months (1 month ago, then 2, then 3, then current month)
    const candidateOffsets = [1, 2, 3, 0];
    let lastMonthChecked = null;

    for (const offset of candidateOffsets) {
      const m = subtractMonths(now, offset);
      const monthLabel = `${m.year}-${String(m.month).padStart(2, '0')}`;
      lastMonthChecked = monthLabel;

      const res = await fetchKeywordsForMonth(accessToken, m);
      if (res.apiDisabled || res.error) {
        return {
          month: monthLabel,
          fetchedAt: new Date().toISOString(),
          ...res,
        };
      }
      if (res.keywords.length > 0) {
        return {
          month: monthLabel,
          fetchedAt: new Date().toISOString(),
          apiDisabled: false,
          error: null,
          keywords: res.keywords,
        };
      }
    }

    return {
      month: lastMonthChecked,
      fetchedAt: new Date().toISOString(),
      apiDisabled: false,
      error: null,
      keywords: [],
    };
  }

  async function getMetrics(days = 30, { refresh = false } = {}) {
    const validDays = Number(days) === 90 ? 90 : 30;
    const key = String(validDays);
    const cache = await dataStore.getAnalyticsCache();

    if (!refresh && cache.metricsByDays?.[key] && !cache.metricsByDays[key].apiDisabled && !cache.metricsByDays[key].error) {
      return { ...cache.metricsByDays[key], fromCache: true };
    }

    const fresh = await fetchMultiDailyMetrics(validDays);
    cache.metricsByDays[key] = fresh;
    await dataStore.saveAnalyticsCache(cache);
    return { ...fresh, fromCache: false };
  }

  async function getKeywords({ refresh = false } = {}) {
    const cache = await dataStore.getAnalyticsCache();
    if (!refresh && cache.keywords && !cache.keywords.apiDisabled && !cache.keywords.error) {
      return { ...cache.keywords, fromCache: true };
    }

    const fresh = await fetchLatestKeywords();
    cache.keywords = fresh;
    await dataStore.saveAnalyticsCache(cache);
    return { ...fresh, fromCache: false };
  }

  async function refreshAll() {
    gbpService.log('INFO', 'Refreshing Business Profile analytics (30d, 90d, and search keywords)...');
    const [metrics30, metrics90, keywords] = await Promise.all([
      getMetrics(30, { refresh: true }),
      getMetrics(90, { refresh: true }),
      getKeywords({ refresh: true }),
    ]);

    if (metrics30.apiDisabled || keywords.apiDisabled) {
      gbpService.log('WARN', 'Business Profile Performance API is not enabled in Google Cloud project.', {
        projectId: config.gcpProjectId,
        service: PERFORMANCE_SERVICE,
      });
    } else if (metrics30.error || keywords.error) {
      gbpService.log('WARN', 'Analytics refresh completed with warnings.', {
        metricsError: metrics30.error,
        keywordsError: keywords.error,
      });
    } else {
      gbpService.log('INFO', `Refreshed analytics: ${keywords.keywords.length} search keyword(s) for ${keywords.month}.`);
    }

    return { metrics30, metrics90, keywords };
  }

  return {
    getMetrics,
    getKeywords,
    refreshAll,
  };
}
