import 'dotenv/config';

export const BUSINESS_NAME = 'NEW G K COLLECTIONS';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const CRON_SCHEDULE = '0 * * * *';
export const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GBP_API_BASE = 'https://mybusiness.googleapis.com/v4';

export const POSITIVE_RATINGS = new Set(['FIVE', 'FOUR']);
export const LOW_RATINGS = new Set(['ONE', 'TWO', 'THREE']);

export function loadConfig() {
  const required = [
    'GEMINI_API_KEY',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REFRESH_TOKEN',
    'GBP_ACCOUNT_ID',
    'GBP_LOCATION_ID',
  ];

  const missingOrPlaceholder = required.filter((key) => {
    const val = process.env[key]?.trim();
    return !val || val.includes('your_');
  });

  if (missingOrPlaceholder.length > 0) {
    throw new Error(
      `Missing or placeholder environment variables: ${missingOrPlaceholder.join(', ')}`
    );
  }

  const accountId = process.env.GBP_ACCOUNT_ID.trim().replace(/^\/+|\/+$/g, '');
  const locationId = process.env.GBP_LOCATION_ID.trim().replace(/^\/+|\/+$/g, '');
  const numericLocationId = locationId.replace(/^locations\//, '');

  const parsedPort = Number.parseInt(process.env.PORT ?? '3500', 10);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : 3500;

  const host = process.env.HOST?.trim() || '0.0.0.0';
  const geminiModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const cronSchedule = process.env.CRON_SCHEDULE?.trim() || CRON_SCHEDULE;

  return {
    businessName: BUSINESS_NAME,
    geminiApiKey: process.env.GEMINI_API_KEY.trim(),
    geminiModel,
    clientId: process.env.GOOGLE_CLIENT_ID.trim(),
    clientSecret: process.env.GOOGLE_CLIENT_SECRET.trim(),
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN.trim(),
    accountId,
    locationId,
    directReviewUrl: `https://business.google.com/n/${numericLocationId}/reviews`,
    port,
    host,
    cronSchedule,
  };
}
