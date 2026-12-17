import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { RedisService } from '../redis/redis.service';

export interface RateUpdateEvent {
  currencyPair: string;
  rate: number;
  timestamp: number;
}

const SNAPSHOT_KEY = 'rates:gateway:snapshot';
const REPLAY_KEY = 'rates:gateway:replay';
const MAX_REPLAY_EVENTS = 100;
const MAX_REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface RatesStore {
  getSnapshot(): Promise<Record<string, number>>;
  setSnapshot(snapshot: Record<string, number>): Promise<void>;
  getReplay(since: number): Promise<RateUpdateEvent[]>;
  pushReplay(event: RateUpdateEvent): Promise<void>;
}

export class InMemoryRatesStore implements RatesStore {
  private snapshot: Record<string, number> = {};
  private replay: RateUpdateEvent[] = [];

  async getSnapshot(): Promise<Record<string, number>> {
    return { ...this.snapshot };
  }

  async setSnapshot(snapshot: Record<string, number>): Promise<void> {
    this.snapshot = { ...snapshot };
  }

  async getReplay(since: number): Promise<RateUpdateEvent[]> {
    return this.replay.filter((e) => e.timestamp > since);
  }

  async pushReplay(event: RateUpdateEvent): Promise<void> {
    this.replay.push(event);
    if (this.replay.length > MAX_REPLAY_EVENTS) {
      this.replay = this.replay.slice(-MAX_REPLAY_EVENTS);
    }
  }
}

export class RedisRatesStore implements RatesStore {
  constructor(private readonly redis: RedisService) {}

  async getSnapshot(): Promise<Record<string, number>> {
    const raw = await this.redis.get(SNAPSHOT_KEY);
    return raw ? JSON.parse(raw) : {};
  }

  async setSnapshot(snapshot: Record<string, number>): Promise<void> {
    await this.redis.set(SNAPSHOT_KEY, JSON.stringify(snapshot));
  }

  async getReplay(since: number): Promise<RateUpdateEvent[]> {
    const raw = await this.redis.lrange(REPLAY_KEY, 0, MAX_REPLAY_EVENTS - 1);
    return raw
      .map((item) => JSON.parse(item) as RateUpdateEvent)
      .filter((e) => e.timestamp > since);
  }

  async pushReplay(event: RateUpdateEvent): Promise<void> {
    await this.redis.lpush(REPLAY_KEY, JSON.stringify(event));
    await this.redis.ltrim(REPLAY_KEY, 0, MAX_REPLAY_EVENTS - 1);
  }
}

@WebSocketGateway({
  namespace: '/rates',
  cors: {
    origin: (origin, callback) => {
      const allowed = (process.env.RATES_CORS_ORIGINS ?? '')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (!origin || allowed.length === 0 || allowed.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed'));
      }
    },
    credentials: true,
  },
})
export class RatesGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(RatesGateway.name);
  private readonly store: RatesStore;

  constructor(
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
  ) {
    this.store = new RedisRatesStore(this.redisService);
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
      const snapshot = await this.store.getSnapshot();
      client.emit('rates.current', snapshot);
    } catch (err) {
      this.logger.error(`Failed to send current rates: ${(err as Error).message}`);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`Client disconnected: ${client.id}`);
  }

  async broadcastRateUpdate(event: RateUpdateEvent): Promise<void> {
    try {
      const snapshot = await this.store.getSnapshot();
      snapshot[event.currencyPair] = event.rate;
      await this.store.setSnapshot(snapshot);
      await this.store.pushReplay(event);
      this.server?.emit('rates.updated', event);
    } catch (err) {
      this.logger.error(`Failed to broadcast rate update: ${(err as Error).message}`);
    }
  }

  @SubscribeMessage('rates.replay')
  async handleReplay(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { lastReceivedAt?: unknown },
  ): Promise<void> {
    const lastReceivedAt = payload?.lastReceivedAt;
    if (typeof lastReceivedAt !== 'number' || !Number.isFinite(lastReceivedAt)) {
      client.emit('rates.replay.error', { message: 'Invalid lastReceivedAt' });
      return;
    }
    const now = Date.now();
    if (lastReceivedAt > now || now - lastReceivedAt > MAX_REPLAY_WINDOW_MS) {
      client.emit('rates.replay.error', { message: 'lastReceivedAt out of window' });
      return;
    }
    try {
      const events = await this.store.getReplay(lastReceivedAt);
      client.emit('rates.replay', events);
    } catch (err) {
      this.logger.error(`Failed to replay rates: ${(err as Error).message}`);
    }
  }
}
