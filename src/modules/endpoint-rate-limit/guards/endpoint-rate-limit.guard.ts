import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { EndpointRateLimitService } from '../services/endpoint-rate-limit.service';

@Injectable()
export class EndpointRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(EndpointRateLimitGuard.name);

  constructor(
    private readonly endpointRateLimitService: EndpointRateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();

    const endpoint = request.route?.path || request.url;
    const method = request.method;

    const userId = request.user?.sub ?? request.user?.id;
    const clientId = userId ? `user:${userId}` : `ip:${request.ip ?? 'unknown'}`;

    try {
      const result = await this.endpointRateLimitService.checkRateLimit(
        endpoint,
        method,
        clientId,
      );

      if (Number.isFinite(result.remaining)) {
        response.setHeader('X-RateLimit-Remaining', result.remaining);
        response.setHeader('X-RateLimit-Limit', result.limit);
      }

      if (!result.allowed) {
        const retryAfterSecs = Math.ceil(result.retryAfterMs / 1000);
        response.setHeader('Retry-After', retryAfterSecs);
        response.setHeader(
          'X-RateLimit-Reset',
          Math.ceil((Date.now() + result.retryAfterMs) / 1000),
        );
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: 'Rate limit exceeded for this endpoint. Please try again later.',
            error: 'Too Many Requests',
            retryAfter: retryAfterSecs,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      return true;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      this.logger.error(`Endpoint rate limit check failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new HttpException(
        {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          message: 'Rate limit service unavailable',
          error: 'Internal Server Error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
