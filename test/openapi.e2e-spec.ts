import { Test } from '@nestjs/testing';
import { SwaggerModule } from '@nestjs/swagger';
import { buildSwaggerConfig } from '../src/bootstrap/swagger-config';
import { DevicesController } from '../src/notifications/devices.controller';
import { NotificationPreferencesController } from '../src/notification-preferences/notification-preferences.controller';
import { QueueMonitorController } from '../src/queues/queue-monitor.controller';
import { ScheduledReportsController } from '../src/scheduled-reports/scheduled-reports.controller';
import { StatementsController } from '../src/statements/statements.controller';
import { DocumentsController } from '../src/documents/documents.controller';
import { ActivityFeedController } from '../src/activity-feed/activity-feed.controller';
import { ReferralController } from '../src/referral/referral.controller';
import { RateAlertsController } from '../src/rate-alerts/rate-alerts.controller';
import { RateAlertHistoryController } from '../src/rate-alerts/history/rate-alert-history.controller';
import { AmlController } from '../src/aml/aml.controller';
import { EndpointRateLimitController } from '../src/modules/endpoint-rate-limit/controllers/endpoint-rate-limit.controller';

const controllers = [
  DevicesController,
  NotificationPreferencesController,
  QueueMonitorController,
  ScheduledReportsController,
  StatementsController,
  DocumentsController,
  ActivityFeedController,
  ReferralController,
  RateAlertsController,
  RateAlertHistoryController,
  AmlController,
  EndpointRateLimitController,
];

/** Builds the document from the real controllers with every dependency mocked. */
describe('OpenAPI contract', () => {
  it('only references defined schemes and summarises every operation', async () => {
    const moduleRef = await Test.createTestingModule({ controllers })
      .useMocker(() => ({}))
      .compile();
    const app = moduleRef.createNestApplication();
    const document = SwaggerModule.createDocument(app, buildSwaggerConfig());
    const schemes = Object.keys(document.components?.securitySchemes ?? {});

    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries<any>(item)) {
        for (const requirement of operation.security ?? []) {
          for (const name of Object.keys(requirement)) {
            expect(schemes).toContain(name);
          }
        }
        expect([path, method, operation.summary]).toEqual([
          path,
          method,
          expect.any(String),
        ]);
      }
    }
    await app.close();
  });
});
