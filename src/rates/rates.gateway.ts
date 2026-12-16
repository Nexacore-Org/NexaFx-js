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
import { wsCorsOptions } from '../config/ws-cors';

interface BufferedEvent {
  timestamp: number;
  currencyPair: string;
  rate: number;
}

const DEFAULT_REPLAY_WINDOW_MS = 5 * 60 * 1000;

@WebSocketGateway({ namespace: '/rates', cors: wsCorsOptions })
@Injectable()
export class RatesGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RatesGateway.name);
  private eventBuffer: BufferedEvent[] = [];
  private currentRates: Map<string, number> = new Map();
  private readonly maxBufferSize = 1000;

  constructor(private readonly config: ConfigService) {}

  handleConnection(client: Socket): void {
    const clientId = client.id;
    this.logger.log(`Client connected: ${clientId}`);

    const currentRates = Array.from(this.currentRates.entries()).map(([currencyPair, rate]) => ({
      currencyPair, rate, timestamp: Date.now(),
    }));
    client.emit('rates.current', currentRates);
  }

  handleDisconnect(client: Socket): void {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('requestReplay')
  handleReplay(client: Socket, lastReceivedAt: number): void {
    const replayWindowMs = this.config.get<number>('RATE_REPLAY_WINDOW_MS') ?? DEFAULT_REPLAY_WINDOW_MS;
    const since = Math.max(Date.now() - replayWindowMs, lastReceivedAt || 0);

    const missed = this.eventBuffer.filter(e => e.timestamp > since);
    if (missed.length > 0) {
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
