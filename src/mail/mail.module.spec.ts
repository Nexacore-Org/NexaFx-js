import { getQueueToken } from '@nestjs/bull';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';

describe('MailModule queue wiring', () => {
  const env = { ...process.env };

  afterAll(() => {
    process.env = env;
  });

  it('gives EmailQueueService the email queue when Bull is enabled', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.DISABLE_BULL;
    // Required after the env change: the module decides its imports on load.
    const { MailModule } = require('./mail.module');
    const { EmailQueueService } = require('./email-queue.service');

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), MailModule],
    })
      .overrideProvider(getQueueToken('email-queue'))
      .useValue({ add: jest.fn() })
      .compile();

    expect(moduleRef.get(EmailQueueService).isEnabled()).toBe(true);
  });
});
