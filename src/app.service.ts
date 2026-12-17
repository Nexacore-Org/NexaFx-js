import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { getQueueToken, InjectQueue } from '@nestjs/bull';
import { ModuleRef } from '@nestjs/core';
import { QUEUE_NAMES } from './queues/queue.constants';
import { DataSource } from 'typeorm';
import { Queue } from 'bull';

const DRAIN_TIMEOUT_MS = 30_000;

@Injectable()
export class AppService implements OnApplicationShutdown {
  private readonly logger = new Logger(AppService.name);

  constructor(
    private readonly dataSource: DataSource,
    @Optional() @InjectQueue('default') private readonly defaultQueue?: Queue,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  getHello(): string {
    return 'Hello World!';
  }

  async onApplicationShutdown(signal?: string) {
    this.logger.log(`Shutdown started by ${signal ?? 'unknown signal'}`);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.drain(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, DRAIN_TIMEOUT_MS);
          timer.unref();
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    this.logger.log('Shutdown completed');
  }

  /** Never rejects: a failing step is logged and the rest still run. */
  private async drain(): Promise<void> {
    const results = await Promise.allSettled(
      this.queues().map(async (queue) => {
        await queue.pause(true);
        await queue.close();
      }),
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error(`Queue close failed: ${String(result.reason)}`);
      }
    }
    try {
      if (this.dataSource?.isInitialized) {
        await this.dataSource.destroy();
        this.logger.log('Database connection closed');
      }
    } catch (error) {
      this.logger.error(`Database close failed: ${(error as Error).message}`);
    }
  }

  private queues(): Queue[] {
    const queues = new Set<Queue>();
    if (this.defaultQueue) queues.add(this.defaultQueue);
    for (const name of Object.values(QUEUE_NAMES)) {
      try {
        const queue = this.moduleRef?.get<Queue>(getQueueToken(name), {
          strict: false,
        });
        if (queue) queues.add(queue);
      } catch {
        // Not registered in this process.
      }
    }
    return [...queues];
  }
}
