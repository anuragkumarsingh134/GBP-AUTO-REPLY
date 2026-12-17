import cron from 'node-cron';
import { loadConfig } from './src/config.js';
import { createGbpService } from './src/gbp-service.js';
import { startServer } from './src/server.js';

const config = loadConfig();
const service = createGbpService(config);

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

service.attachScheduler(scheduledTask);

const webServer = await startServer(config, service);

service.log(
  'INFO',
  `Dashboard ready at ${webServer.url} — Auto-watching is OFF by default. Click "Start Watching" on the web page to enable auto mode.`
);
void service.refreshReviewsOnly().catch(() => {});

async function handleShutdown(signal) {
  service.log('INFO', `Received ${signal}. Stopping watcher, scheduler, and web server...`);
  try {
    await service.stopWatching();
    await scheduledTask.destroy();
  } catch (err) {
    service.logError('Error while stopping cron task:', err);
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
