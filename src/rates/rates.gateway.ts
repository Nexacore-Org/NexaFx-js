import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { wsAllowRequest, wsCorsOptions } from '../config/ws-cors';

interface BufferedEvent {
  timestamp: number;
  currencyPair: string;
  rate: number;
}

const DEFAULT_REPLAY_WINDOW_MS = 5 * 60 * 1000;
const REPLAY_INTERVAL_MS = 5000;
const MAX_CONNECTIONS_PER_IP = 20;

@WebSocketGateway({
  namespace: '/rates',
  cors: wsCorsOptions,
  allowRequest: wsAllowRequest,
})
@Injectable()
export class RatesGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RatesGateway.name);
  private eventBuffer: BufferedEvent[] = [];
  private currentRates: Map<string, number> = new Map();
  private readonly maxBufferSize = 1000;
  private readonly lastReplayAt = new Map<string, number>();
  private readonly connectionsByIp = new Map<string, Set<string>>();

  constructor(private readonly config: ConfigService) {}

  handleConnection(client: Socket): void {
    const clientId = client.id;
    const ip = client.handshake?.address;
    if (ip) {
      const open = this.connectionsByIp.get(ip) ?? new Set<string>();
      if (open.size >= MAX_CONNECTIONS_PER_IP) {
        client.disconnect(true);
        return;
      }
      this.connectionsByIp.set(ip, open.add(clientId));
    }
    this.logger.log(`Client connected: ${clientId}`);

    const currentRates = Array.from(this.currentRates.entries()).map(([currencyPair, rate]) => ({
      currencyPair, rate, timestamp: Date.now(),
    }));
    client.emit('rates.current', currentRates);
  }

  handleDisconnect(client: Socket): void {
    this.lastReplayAt.delete(client.id);
    const ip = client.handshake?.address;
    const open = ip ? this.connectionsByIp.get(ip) : undefined;
    open?.delete(client.id);
    if (ip && open?.size === 0) this.connectionsByIp.delete(ip);
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('requestReplay')
  handleReplay(client: Socket, lastReceivedAt: unknown): void {
    const value = lastReceivedAt ?? 0;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      client.emit('rates.error', { message: 'since must be a timestamp' });
      return;
    }
    const last = this.lastReplayAt.get(client.id);
    if (last !== undefined && Date.now() - last < REPLAY_INTERVAL_MS) return;

    const replayWindowMs =
      this.config.get<number>('RATE_REPLAY_WINDOW_MS') ??
      DEFAULT_REPLAY_WINDOW_MS;
    const since = Math.max(Date.now() - replayWindowMs, value);

    // The buffer is per instance: after reconnecting to another replica a
    // client may see a different replay.
    const missed = this.eventBuffer.filter((e) => e.timestamp > since);
    if (missed.length > 0) {
      this.lastReplayAt.set(client.id, Date.now());
      client.emit('rates.replay', missed);
    }
  }

  /**
   * Seeds the current-rate snapshot without emitting or buffering an update.
   * Used at startup so clients connecting before the first refresh cycle still
   * receive real rates in `rates.current` rather than an empty array.
   */
  seedCurrentRates(rates: Array<{ currencyPair: string; rate: number }>): void {
    for (const { currencyPair, rate } of rates) {
      this.currentRates.set(currencyPair, rate);
    }
    this.logger.log(`Seeded ${rates.length} current rate(s)`);
  }

  broadcastRateUpdate(currencyPair: string, rate: number): void {
    const event: BufferedEvent = { currencyPair, rate, timestamp: Date.now() };

    this.currentRates.set(currencyPair, rate);
    this.eventBuffer.push(event);

    if (this.eventBuffer.length > this.maxBufferSize) {
      this.eventBuffer = this.eventBuffer.slice(-this.maxBufferSize);
    }

    this.server?.emit('rates.updated', event);
  }
}
