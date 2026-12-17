import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { DataSource } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';

const CHECK_TIMEOUT_MS = 2000;

const DEFAULT_HORIZON_URLS: Record<string, string> = {
  PUBLIC: 'https://horizon.stellar.org',
  TESTNET: 'https://horizon-testnet.stellar.org',
};

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly http: HttpService,
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async check(): Promise<Record<string, string>> {
    const [stellar, database] = await Promise.allSettled([
      this.checkHorizon(),
      this.checkDatabase(),
    ]);
    const stellarStatus = this.status('Horizon', stellar);
    const dbStatus = this.status('Database', database);

    const isHealthy = stellarStatus === 'connected' && dbStatus === 'connected';
    return {
      status: isHealthy ? 'healthy' : 'unhealthy',
      stellar: stellarStatus,
      database: dbStatus,
    };
  }

  private resolveHorizonUrl(): string {
    const configured =
      this.config?.get<string>('STELLAR_HORIZON_URL') ||
      process.env.STELLAR_HORIZON_URL;
    if (configured) return configured;

    const network =
      this.config?.get<string>('STELLAR_NETWORK') ||
      process.env.STELLAR_NETWORK ||
      'PUBLIC';
    return DEFAULT_HORIZON_URLS[network] || DEFAULT_HORIZON_URLS.PUBLIC;
  }

  private async checkHorizon(): Promise<void> {
    const url = this.resolveHorizonUrl();
    await firstValueFrom(
      this.http
        .get(url, { timeout: CHECK_TIMEOUT_MS })
        .pipe(timeout(CHECK_TIMEOUT_MS)),
    );
  }

  private async checkDatabase(): Promise<void> {
    if (!this.dataSource) return;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.dataSource.query('SELECT 1'),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('database check timed out')),
            CHECK_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private status(name: string, result: PromiseSettledResult<void>): string {
    if (result.status === 'fulfilled') return 'connected';
    this.logger.warn(`${name} check failed: ${(result.reason as Error).message}`);
    return 'disconnected';
  }
}
