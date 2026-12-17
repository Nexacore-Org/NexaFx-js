import { ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';

/** The underlying HTTP request for REST and GraphQL executions alike. */
export function getHttpRequest<T = any>(context: ExecutionContext): T {
  if (context.getType<string>() === 'graphql') {
    return GqlExecutionContext.create(context).getContext().req as T;
  }
  return context.switchToHttp().getRequest<T>();
}

/** True for transports that carry an HTTP request (not WebSocket or RPC). */
export function hasHttpRequest(context: ExecutionContext): boolean {
  const type = context.getType<string>();
  return type === 'http' || type === 'graphql';
}
