import cron from 'node-cron';
import { loadConfig } from './src/config.js';
import { createDataStore } from './src/data-store.js';
import { createGbpService } from './src/gbp-service.js';
import { createAnalyticsService } from './src/analytics-service.js';
import { createProfileService } from './src/profile-service.js';
import { startServer } from './src/server.js';

const config = loadConfig();
const dataStore = createDataStore(config.dataDir);
const service = createGbpService(config, dataStore);
await service.initPersistence();

const analyticsService = createAnalyticsService(config, service, dataStore);
const profileService = createProfileService(config, service, dataStore);

service.log('INFO', `Initializing GBP Review Responder for "${config.businessName}" (model: ${config.geminiModel})`);

const scheduledTask = cron.createTask(
  config.cronSchedule,
  () => {
    if (service.getPublicState().isWatching) {
      void service.processReviews();
    }
  },
  {
    noOverlap: true,
    name: 'gbp-review-monitor',
  }
);

const weeklyHealthTask = cron.schedule(
  config.healthCronSchedule,
  () => {
    void profileService.runHealthCheck().catch((err) => {
      service.logError('Weekly profile health check failed:', err);
    });
  },
  {
    noOverlap: true,
    name: 'gbp-profile-health-check',
  }
);

service.attachScheduler(scheduledTask);

const webServer = await startServer(config, service, {
  analyticsService,
  profileService,
});

service.log(
  'INFO',
  `Dashboard ready at ${webServer.url} — Auto-watching is OFF by default. Click "Start Watching" on the web page to enable auto mode.`
);
void service.refreshReviewsOnly().catch(() => {});

async function handleShutdown(signal) {
  service.log('INFO', `Received ${signal}. Stopping watcher, schedulers, and web server...`);
  try {
    await service.stopWatching();
    await scheduledTask.destroy();
    await weeklyHealthTask.destroy();
  } catch (err) {
    service.logError('Error while stopping cron tasks:', err);
  }
  try {
    await webServer.close();
  } catch (err) {
    service.logError('Error while stopping web server:', err);
  }
  process.exit(0);
}

process.on('SIGINT', () => {
  void handleShutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void handleShutdown('SIGTERM');
});
