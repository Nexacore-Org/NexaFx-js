import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccountStatusService, USER_ACCESS_CHANGED_EVENT } from '../auth/account-status.service';
import { JwtPayload } from '../auth/jwt-payload';
import { TokenType } from '../auth/token-types';
import { wsAllowRequest, wsCorsOptions } from '../config/ws-cors';
import {
  ACCOUNT_FROZEN_EVENT,
  AccountFreezeService,
} from '../modules/account-freeze/services/account-freeze.service';
import { RefreshTokensService } from '../tokens/refresh-tokens.service';

interface TransactionStatusEvent {
  transactionId: string;
  userId?: string;
  senderId?: string;
  receiverId?: string;
  amount?: number;
  currency?: string;
  reference?: string;
  reversalTransactionId?: string;
  reversedBy?: string;
  reason?: string;
  timestamp?: unknown;
}

const room = (userId: string) => `user:${userId}`;

@WebSocketGateway({
  namespace: '/transactions',
  cors: wsCorsOptions,
  allowRequest: wsAllowRequest,
})
@Injectable()
export class TransactionsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(TransactionsGateway.name);
  private readonly expiryTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly accountStatus: AccountStatusService,
    private readonly refreshTokens: RefreshTokensService,
    private readonly accountFreeze: AccountFreezeService,
  ) {}

  /** A client receives nothing until it has joined its own room, which requires a valid token. */
  async handleConnection(client: Socket): Promise<void> {
    try {
      const payload = await this.authenticate(client);
      const userId = payload.sub as string;
      await client.join(room(userId));
      if (payload.exp) {
        this.expiryTimers.set(
          client.id,
          setTimeout(() => client.disconnect(true), Math.max(0, payload.exp * 1000 - Date.now())),
        );
      }
      this.logger.log(`Transaction client connected: ${client.id}`);
    } catch {
      this.logger.warn(`Refused transaction socket ${client.id}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    clearTimeout(this.expiryTimers.get(client.id));
    this.expiryTimers.delete(client.id);
    this.logger.log(`Transaction client disconnected: ${client.id}`);
  }

  /** Same checks as the HTTP JwtAuthGuard, plus account freeze. */
  private async authenticate(client: Socket): Promise<JwtPayload & { exp?: number }> {
    const token = (client.handshake.auth as { token?: unknown })?.token;
    if (typeof token !== 'string' || !token) throw new Error('Missing token');

    const secret = String(this.config.get('jwt.secret') ?? '');
    const payload = this.jwtService.verify<JwtPayload & { exp?: number }>(token, { secret });
    const userId = payload.sub;
    if (payload.typ !== TokenType.ACCESS || !userId) throw new Error('Not an access token');

    await this.accountStatus.assertTokenAccepted(payload);
    if (!(await this.accountStatus.isAllowedToAuthenticate(userId))) throw new Error('Inactive');
    if (payload.sid && !(await this.refreshTokens.isSessionActive(userId, payload.sid))) {
      throw new Error('Session revoked');
    }
    if (await this.accountFreeze.isAccountFrozen(userId)) throw new Error('Frozen');
    return payload;
  }

  @OnEvent(ACCOUNT_FROZEN_EVENT)
  handleAccountFrozen({ userId }: { userId: string }): void {
    this.server?.in(room(userId)).disconnectSockets(true);
  }

  @OnEvent(USER_ACCESS_CHANGED_EVENT)
  handleAccessChanged({ userId, revokeTokens }: { userId: string; revokeTokens: boolean }): void {
    if (revokeTokens) this.server?.in(room(userId)).disconnectSockets(true);
  }

  @OnEvent('transactions.completed')
  handleTransactionCompleted(payload: TransactionStatusEvent): void {
    this.publish(payload, 'completed');
  }

  @OnEvent('transactions.deposit.completed')
  handleDepositCompleted(payload: TransactionStatusEvent): void {
    this.publish(payload, 'completed');
  }

  @OnEvent('transactions.withdrawal.completed')
  handleWithdrawalCompleted(payload: TransactionStatusEvent): void {
    this.publish(payload, 'completed');
  }

  @OnEvent('transactions.swap.completed')
  handleSwapCompleted(payload: TransactionStatusEvent): void {
    this.publish(payload, 'completed');
  }

  @OnEvent('transactions.swap.failed')
  handleSwapFailed(payload: TransactionStatusEvent): void {
    this.publish(payload, 'failed');
  }

  @OnEvent('transactions.reversed')
  handleTransactionReversed(payload: TransactionStatusEvent): void {
    this.publish(payload, 'reversed');
  }

  broadcastTransactionStatus(payload: TransactionStatusEvent & { status: string }): void {
    this.publish(payload, payload.status);
  }

  /** Send to the parties only, each from their own perspective. */
  private publish(payload: TransactionStatusEvent, status: string): void {
    const { senderId, receiverId, userId } = payload;
    const base = { transactionId: payload.transactionId, status };

    if (senderId || receiverId) {
      for (const owner of new Set([senderId, receiverId])) {
        if (!owner) continue;
        const outgoing = owner === senderId;
        this.server?.to(room(owner)).emit('transaction.status', {
          ...base,
          direction: outgoing ? 'outgoing' : 'incoming',
          counterpartyId: outgoing ? receiverId : senderId,
          amount: payload.amount,
          currency: payload.currency,
          reference: payload.reference,
          timestamp: payload.timestamp,
        });
      }
    } else if (userId) {
      const { reversedBy: _staff, ...own } = payload;
      this.server?.to(room(userId)).emit('transaction.status', { ...own, status });
    }
  }
}
