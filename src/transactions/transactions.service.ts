import { DomainEvent } from '../common/events/domain-events';
import { Injectable, BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException, Optional, ServiceUnavailableException, UnprocessableEntityException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import Big from 'big.js';
import { randomUUID } from 'crypto';
import { CsvValue, toCsv } from '../common/csv/csv.util';
import { Transaction, TransactionStatus } from './transaction.entity';
import { WalletsService } from '../wallet/wallets.service';
import { StellarService } from '../stellar/stellar.service';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import { UsersService } from '../users/users.service';
import { TransactionLimitService } from './transaction-limit.service';
import { TermsAcceptanceService } from '../terms/terms-acceptance.service';
import { UserDeactivationService } from '../modules/user-deactivation/services/user-deactivation.service';
import { FeesService } from '../fees/fees.service';
import { AccountFreezeService } from '../modules/account-freeze/services/account-freeze.service';
import { ExchangeRateService } from '../fx/exchange-rate.service';
import { AmlGateService } from '../aml/aml-gate.service';
import { TransactionEvent } from '../common/events/transaction-events';

export interface TransferDto {
  senderId: string;
  receiverId: string;
  amount: number;
  currency: string;
  reference: string;
  metadata?: Record<string, unknown>;
}

export interface TransactionFilters {
  userId?: string;
  status?: TransactionStatus;
  currency?: string;
  receiptNumber?: string;
  startDate?: string;
  endDate?: string;
  type?: string;
  page?: number;
  limit?: number;
}

export interface SwapPreviewDto {
  userId: string;
  fromAmount: number;
  fromCurrency: string;
  toCurrency: string;
}

export interface SwapPreviewResponse {
  fromCurrency: string;
  toCurrency: string;
  fromAmount: number;
  toAmount: number;
  rate: number;
}

export interface ReverseTransactionDto {
  reason: string;
}

export interface DepositDto {
  userId: string;
  amount: number;
  currency: string;
  reference: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

export interface WithdrawalDto {
  userId: string;
  amount: number;
  currency: string;
  reference: string;
  destinationAddress: string;
  metadata?: Record<string, unknown>;
}

export interface SwapDto {
  userId: string;
  fromAmount: number;
  fromCurrency: string;
  toAmount: number;
  toCurrency: string;
  reference: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

const MAX_RETRIES = 3;

@Injectable()
export class TransactionsService implements OnModuleInit {
  private readonly logger = new Logger(TransactionsService.name);

  constructor(
    @InjectRepository(Transaction)
    private readonly txRepo: Repository<Transaction>,
    private readonly dataSource: DataSource,
    private readonly walletsService: WalletsService,
    private readonly stellarService: StellarService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly usersService: UsersService,
    private readonly events: EventEmitter2,
    private readonly limitService: TransactionLimitService,
    private readonly feesService: FeesService,
    private readonly exchangeRateService: ExchangeRateService,
    private readonly deactivationService: UserDeactivationService,
    private readonly termsService: TermsAcceptanceService,
    @Optional() private readonly accountFreezeService?: AccountFreezeService,
    @Optional() private readonly amlGate?: AmlGateService,
  ) {}

  /** Tells admins about large movements; never affects the transaction. */
  private async alertIfHighValue(
    userId: string,
    tx: Transaction,
  ): Promise<void> {
    try {
      const threshold =
        Number(process.env.WITHDRAWAL_LARGE_AMOUNT_THRESHOLD_USD) || 10000;
      const currency = String(tx.currency).toUpperCase();
      const rate =
        currency === 'USD'
          ? 1
          : (await this.exchangeRateService.getRate(currency, 'USD')).rate;
      if (Number(tx.amount) * rate <= threshold) return;
      this.events.emit(DomainEvent.ADMIN_HIGH_VALUE, {
        type: 'high-value-transaction',
        severity: 'high',
        title: 'High-value transaction',
        message: `Transaction ${tx.id}: ${tx.amount} ${currency}`,
        metadata: { userId, transactionId: tx.id },
      });
    } catch (error) {
      this.logger.warn(
        `High-value check failed for ${tx.id}: ${(error as Error).message}`,
      );
    }
  }

  /** Deadline after which the scheduled job times out a still-PENDING transaction. */
  private nextPendingTimeoutAt(): Date {
    const minutes =
      this.configService.get<number>('scheduledJobs.pendingTxTimeoutMinutes') ?? 30;
    return new Date(Date.now() + minutes * 60 * 1000);
  }

  async onModuleInit(): Promise<void> {
    const secret = this.configService.get<string>('STELLAR_HOT_WALLET_SECRET');
    if (!secret) {
      throw new Error(
        '[STARTUP BLOCKED] STELLAR_HOT_WALLET_SECRET is not configured. ' +
          'Set it in your environment variables before starting the server.',
      );
    }
  }

  private getStellarSecretKey(): string {
    const secret = this.configService.get<string>('STELLAR_HOT_WALLET_SECRET');
    if (!secret) {
      throw new BadRequestException('Stellar secret key is not configured');
    }
    return secret;
  }

  async transfer(dto: TransferDto): Promise<Transaction> {
    await this.termsService.ensureAccepted(dto.senderId);

    const isDeactivated = await this.deactivationService.isUserDeactivated(dto.senderId);
    if (isDeactivated) {
      throw new ForbiddenException('Account has been deactivated. Cannot perform transactions.');
    }

    // A compliance freeze blocks every outgoing money movement.
    await this.accountFreezeService?.assertNotFrozen(dto.senderId);

    if (!(dto.amount > 0)) {
      throw new BadRequestException('Amount must be positive');
    }
    if (dto.amount <= 0) {
      throw new BadRequestException('Transfer amount must be positive');
    }
    if (dto.senderId === dto.receiverId) {
      throw new BadRequestException('Sender and receiver must differ');
    }

    // Transfer fee is explicitly zero (#1422) — only the principal is limited.
    const reservedUsd = await this.limitService.check(dto.senderId, dto.amount, dto.currency);
    // Give the reserved limit headroom back unless the transfer completed (#1376).
    let succeeded = false;
    try {
    const senderBalance = await this.walletsService.getBalance(
      dto.senderId,
      dto.currency,
    );
    if (senderBalance.balance < dto.amount) {
      throw new BadRequestException('Insufficient balance');
    }

    // The receiver must exist and be active before any row is written.
    const receiver = await this.usersService.findByIdOrNull(dto.receiverId);
    if (!receiver || (await this.deactivationService.isUserDeactivated(dto.receiverId))) {
      throw new NotFoundException('Receiver not found');
    }

    // Watchlist screening happens before any row or balance changes.
    await this.amlGate?.assertTransferAllowed({
      senderId: dto.senderId,
      counterpartyName: `${receiver.firstName} ${receiver.lastName}`.trim(),
      amount: dto.amount,
      currency: dto.currency,
    });

    // Generate a reference when omitted; replay an identical duplicate, else 409.
    if (!dto.reference) {
      dto.reference = `txn_${randomUUID()}`;
    } else {
      const existing = await this.txRepo.findOne({ where: { reference: dto.reference } });
      if (existing) {
        if (
          existing.senderId === dto.senderId &&
          new Big(String(existing.amount)).eq(new Big(String(dto.amount))) &&
          existing.currency === dto.currency
        ) {
          return existing;
        }
        throw new ConflictException('Transaction reference already exists');
      }
    }

    // Phase 1: persist PENDING record before any blockchain/balance changes
    const tx = this.txRepo.create({ ...dto, status: TransactionStatus.PENDING, pendingTimeoutAt: this.nextPendingTimeoutAt() });
    await this.txRepo.save(tx);
    await this.generateReceiptNumber(tx);

    try {
      await this.dataSource.transaction(async (manager) => {
        await this.walletsService.adjustBalance(dto.senderId, dto.currency, -dto.amount, manager);
        await this.walletsService.adjustBalance(dto.receiverId, dto.currency, dto.amount, manager);
        if (tx.metadata) {
          tx.metadata = { ...tx.metadata, debitedAt: new Date().toISOString() };
        } else {
          tx.metadata = { debitedAt: new Date().toISOString() };
        }
        await manager.save(Transaction, tx);

        tx.status = TransactionStatus.COMPLETED;
        tx.completedAt = new Date();
        await manager.save(Transaction, tx);
      });
    } catch (err) {
      // The whole block ran in one DB transaction, so the balance moves were rolled back.
      // Mark the row FAILED and rethrow the original error instead of returning PENDING.
      this.logger.error(
        `Transfer ${tx.id} (ref=${tx.reference}) failed and was rolled back`,
        err instanceof Error ? err.stack : String(err),
      );
      const { debitedAt: _debitedAt, ...restMetadata } = (tx.metadata ?? {}) as Record<string, unknown>;
      tx.metadata = { ...restMetadata, failureReason: err instanceof Error ? err.message : String(err) };
      tx.status = TransactionStatus.FAILED;
      try {
        await this.txRepo.save(tx);
      } catch (saveErr) {
        this.logger.error(`Failed to mark transfer ${tx.id} FAILED`, saveErr as Error);
      }
      this.events.emit('transactions.failed', {
        transactionId: tx.id,
        senderId: tx.senderId,
        receiverId: tx.receiverId,
        amount: tx.amount,
        currency: tx.currency,
        reference: tx.reference,
        timestamp: new Date(),
      });
      throw err;
    }

    this.events.emit(TransactionEvent.COMPLETED, {
      transactionId: tx.id,
      senderId: tx.senderId,
      receiverId: tx.receiverId,
      amount: tx.amount,
      currency: tx.currency,
      reference: tx.reference,
      timestamp: new Date(),
    });
    void this.alertIfHighValue(dto.senderId, tx);
    succeeded = true;
    return tx;
    } finally {
      if (!succeeded) await this.releaseLimit(dto.senderId, reservedUsd);
    }
  }

  private static readonly DEFAULT_LIMIT = 20;
  private static readonly MAX_LIMIT = 100;

  async findHistory(filters: TransactionFilters): Promise<{
    items: Transaction[];
    total: number;
    page: number;
    limit: number;
  }> {
    const {
      userId,
      status,
      currency,
      receiptNumber,
      startDate,
      endDate,
      type,
      page = 1,
      limit,
    } = filters;

    const effectiveLimit = Math.min(
      Math.max(limit ?? TransactionsService.DEFAULT_LIMIT, 1),
      TransactionsService.MAX_LIMIT,
    );

    const qb = this.txRepo
      .createQueryBuilder('tx')
      .orderBy('tx.createdAt', 'DESC')
      // createdAt is not unique; the id tie-breaker keeps paging stable.
      .addOrderBy('tx.id', 'DESC')
      .skip((page - 1) * effectiveLimit)
      .take(effectiveLimit)
      .leftJoinAndSelect('tx.sender', 'sender')
      .leftJoinAndSelect('tx.receiver', 'receiver');

    if (userId) {
      qb.andWhere('(tx.senderId = :uid OR tx.receiverId = :uid)', {
        uid: userId,
      });
    }
    if (status) {
      qb.andWhere('tx.status = :status', { status });
    }
    if (currency) {
      qb.andWhere('tx.currency = :currency', { currency });
    }
    if (receiptNumber) {
      qb.andWhere('tx.receiptNumber = :receiptNumber', { receiptNumber });
    }
    if (startDate) {
      qb.andWhere('tx.createdAt >= :startDate', { startDate });
    }
    if (endDate) {
      qb.andWhere('tx.createdAt <= :endDate', { endDate });
    }
    if (type) {
      qb.andWhere("tx.metadata->>'type' = :type", { type });
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit: effectiveLimit };
  }

  async findById(id: string): Promise<Transaction> {
    const tx = await this.txRepo.findOne({ where: { id } });
    if (!tx) throw new NotFoundException(`Transaction ${id} not found`);
    return tx;
  }

  async findByIdForUser(id: string, userId: string): Promise<Transaction> {
    const tx = await this.txRepo.findOne({ where: { id } });
    if (!tx) throw new NotFoundException(`Transaction ${id} not found`);
    if (tx.senderId !== userId && tx.receiverId !== userId) {
      throw new NotFoundException(`Transaction ${id} not found`);
    }
    return tx;
  }

  async updateTags(
    id: string,
    userId: string,
    tag?: string,
    tags?: string[],
  ): Promise<Transaction> {
    const tx = await this.findById(id);
    if (tx.senderId !== userId) {
      throw new BadRequestException('Only the sender can tag a transaction');
    }
    if (tag !== undefined) tx.tag = tag;
    if (tags !== undefined) tx.tags = tags;
    return this.txRepo.save(tx);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Return reserved limit headroom after a transaction that did not move money. Never throws. */
  private async releaseLimit(userId: string, reservedUsd: number | undefined): Promise<void> {
    if (typeof reservedUsd !== 'number' || !(reservedUsd > 0)) return;
    try {
      await this.limitService.release(userId, reservedUsd);
    } catch (err) {
      this.logger.error(`Failed to release limit for ${userId}`, err as Error);
    }
  }

  private checkDailyLimit(_amount: number): void {
    // Superseded by TransactionLimitService.check() — kept as no-op for backward compat
  }

  /**
   * Assign the human-readable receipt number (NXF-YYYY-NNNNNN) and persist it.
   *
   * Postgres uses the `transaction_receipt_seq` sequence; any sequence error is
   * logged and rethrown rather than silently switching to a scheme that can
   * collide on the UNIQUE index. Other drivers (sqlite in tests) use a random
   * suffix and retry on a unique-violation.
   */
  private async generateReceiptNumber(tx: Transaction): Promise<void> {
    const year = new Date().getFullYear();

    if (this.dataSource.options?.type === 'postgres') {
      try {
        const result = (await this.dataSource.query(
          `SELECT nextval('transaction_receipt_seq') AS seq`,
        )) as Array<{ seq: string }>;
        const row = result[0];
        if (!row) {
          throw new Error('transaction_receipt_seq returned no value');
        }
        tx.receiptNumber = `NXF-${year}-${String(row.seq).padStart(6, '0')}`;
      } catch (err) {
        this.logger.error('Failed to allocate a receipt number from the sequence', err as Error);
        throw err;
      }
      await this.txRepo.save(tx);
      return;
    }

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      // 8 hex chars keeps the value within the varchar(32) column: "NXF-2026-" + 8.
      tx.receiptNumber = `NXF-${year}-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
      try {
        await this.txRepo.save(tx);
        return;
      } catch (err) {
        if (!TransactionsService.isUniqueViolation(err) || attempt === maxAttempts) {
          throw err;
        }
        this.logger.warn(`Receipt number collision (attempt ${attempt}); retrying`);
      }
    }
  }

  private static isUniqueViolation(err: unknown): boolean {
    const e = err as { code?: string; message?: string };
    return (
      e?.code === '23505' ||
      e?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      /UNIQUE constraint failed|duplicate key value/i.test(e?.message ?? '')
    );
  }

  // ---------------------------------------------------------------------------
  // Deposit — #1423: stays PENDING (no credit) until confirmDeposit verifies it
  // ---------------------------------------------------------------------------

  async createDeposit(dto: DepositDto): Promise<Transaction> {
    if (!(dto.amount > 0)) {
      throw new BadRequestException('Amount must be positive');
    }
    // #1424: compliance gates — a deactivated or frozen account must not move money.
    if (await this.deactivationService.isUserDeactivated(dto.userId)) {
      throw new ForbiddenException('Account has been deactivated. Cannot perform transactions.');
    }
    await this.accountFreezeService?.assertNotFrozen(dto.userId);

    await this.termsService.ensureAccepted(dto.userId);
    const fee = this.feesService.calculateFee(dto.amount);
    const totalChecked = dto.amount + fee.feeAmount; // #742: fee included in limit check
    await this.limitService.check(dto.userId, totalChecked, dto.currency);

    const tx = this.txRepo.create({
      senderId: dto.userId,
      receiverId: dto.userId,
      amount: dto.amount,
      currency: dto.currency,
      fee: fee.feeAmount,
      reference: dto.reference,
      metadata: { ...dto.metadata, type: 'deposit' },
      status: TransactionStatus.PENDING,
      pendingTimeoutAt: this.nextPendingTimeoutAt(),
    });
    await this.txRepo.save(tx);
    // The id only exists after the first save; generateReceiptNumber() persists this too.
    tx.metadata = { ...tx.metadata, fullTransactionId: tx.id };
    await this.generateReceiptNumber(tx);

    // #1422: record the fee up-front so the stored fee equals what will be charged.
    await this.feesService.recordFee({
      transactionId: tx.id,
      userId: dto.userId,
      transactionType: 'deposit',
      amount: dto.amount,
      feeAmount: fee.feeAmount,
      currency: dto.currency,
      reason: fee.reason,
    });

    // #1423: money has not arrived yet — no adjustBalance, no COMPLETED here.
    // The user should attach tx.reference as the memo/reference of the transfer;
    // confirmDeposit() credits the wallet once the payment is verified.
    return tx;
  }

  // ---------------------------------------------------------------------------
  // Deposit confirmation — #1423: credit only after the payment is verified
  // ---------------------------------------------------------------------------

  async confirmDeposit(userId: string, transactionId: string, txHash: string): Promise<Transaction> {
    const tx = await this.txRepo.findOne({ where: { id: transactionId } });
    if (!tx || tx.senderId !== userId || tx.metadata?.type !== 'deposit') {
      throw new NotFoundException(`Deposit ${transactionId} not found`);
    }
    if (tx.status !== TransactionStatus.PENDING) {
      throw new UnprocessableEntityException(
        `Deposit ${transactionId} cannot be confirmed (current status: ${tx.status})`,
      );
    }
    if (!txHash || !txHash.trim()) {
      throw new BadRequestException('txHash is required to confirm a deposit');
    }
    const duplicate = await this.txRepo.findOne({ where: { txHash } });
    if (duplicate && duplicate.id !== transactionId) {
      throw new ConflictException('Transaction hash has already been used by another transaction');
    }

    // Horizon payment verification is the follow-up (#1423); for now the hash is
    // accepted, stored, and the wallet is credited.
    const cleanHash = txHash.trim();
    try {
      // Lock the row, re-check status and credit + complete atomically.
      const done = await this.dataSource.transaction(async (manager) => {
        const locked = await manager.findOne(Transaction, {
          where: { id: transactionId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!locked || locked.status !== TransactionStatus.PENDING) {
          throw new UnprocessableEntityException(
            `Deposit ${transactionId} cannot be confirmed (current status: ${locked?.status})`,
          );
        }
        locked.txHash = cleanHash;
        // Credit only the principal — the fee was recorded at deposit creation (#1422).
        const principal = new Big(String(locked.amount)).minus(String(locked.fee ?? 0));
        const credit = principal.lt(0) ? new Big(0) : principal; // never below zero
        await this.walletsService.adjustBalance(userId, locked.currency, Number(credit.toFixed(8)), manager);
        locked.status = TransactionStatus.COMPLETED;
        locked.completedAt = new Date();
        return manager.save(Transaction, locked);
      });
      await this.usersService.invalidateWalletBalanceCache(userId);
      this.events.emit(TransactionEvent.DEPOSIT_COMPLETED, { transactionId: done.id, userId });
      return done;
    } catch (err) {
      // Credit and completion share one DB transaction, so nothing was credited — safe to retry.
      await this.auditService.log({
        userId,
        action: 'transaction.deposit.confirm_failed',
        entityType: 'transaction',
        entityId: tx.id,
        after: { txHash: cleanHash, error: (err as Error).message },
      });
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Withdrawal — #739: restore balance on Stellar failure; #742: fee-before-limit
  // ---------------------------------------------------------------------------

  async createWithdrawal(dto: WithdrawalDto): Promise<Transaction> {
    if (!(dto.amount > 0)) {
      throw new BadRequestException('Amount must be positive');
    }
    // #1424: compliance gates — a deactivated or frozen account must not move money.
    if (await this.deactivationService.isUserDeactivated(dto.userId)) {
      throw new ForbiddenException('Account has been deactivated. Cannot perform transactions.');
    }
    await this.accountFreezeService?.assertNotFrozen(dto.userId);

    const fee = this.feesService.calculateFee(dto.amount);
    await this.termsService.ensureAccepted(dto.userId);

    // #789: Check destination account exists before proceeding
    const destinationExists = await this.stellarService.accountExists(dto.destinationAddress);
    if (!destinationExists) {
      throw new BadRequestException(
        `Destination Stellar account (${dto.destinationAddress}) is not funded. ` +
          'The recipient account must have a minimum balance of 1 XLM.',
      );
    }

    const totalChecked = dto.amount + fee.feeAmount; // #742: fee included in limit check
    const reservedUsd = await this.limitService.check(dto.userId, totalChecked, dto.currency);
    // Give the reserved limit headroom back unless the money actually moved (#1376).
    let succeeded = false;
    try {
      const balance = await this.walletsService.getBalance(dto.userId, dto.currency);
      if (balance.balance < totalChecked) {
        throw new BadRequestException('Insufficient balance including fee');
      }

      const tx = this.txRepo.create({
        senderId: dto.userId,
        receiverId: dto.userId,
        amount: dto.amount,
        currency: dto.currency,
        fee: fee.feeAmount,
        reference: dto.reference,
        metadata: { ...dto.metadata, type: 'withdrawal', destinationAddress: dto.destinationAddress },
        status: TransactionStatus.PENDING,
        pendingTimeoutAt: this.nextPendingTimeoutAt(),
      });
      await this.txRepo.save(tx);
      await this.generateReceiptNumber(tx);

      await this.walletsService.adjustBalance(dto.userId, dto.currency, -totalChecked);
      if (tx.metadata) {
        tx.metadata = { ...tx.metadata, debitedAt: new Date().toISOString() };
        await this.txRepo.save(tx);
      } else {
        tx.metadata = { debitedAt: new Date().toISOString() };
        await this.txRepo.save(tx);
      }

      try {
        // Stellar / blockchain submission would happen here
        tx.status = TransactionStatus.COMPLETED;
        tx.completedAt = new Date();
        await this.txRepo.save(tx);
        // #1422: record the withdrawal fee the same way swaps do.
        await this.feesService.recordFee({
          transactionId: tx.id,
          userId: dto.userId,
          transactionType: 'withdrawal',
          amount: dto.amount,
          feeAmount: fee.feeAmount,
          currency: dto.currency,
          reason: fee.reason,
        });
        await this.usersService.invalidateWalletBalanceCache(dto.userId);
        this.events.emit(TransactionEvent.WITHDRAWAL_COMPLETED, { transactionId: tx.id, userId: dto.userId });
      void this.alertIfHighValue(dto.userId, tx);
        succeeded = true;
        return tx;
      } catch (err) {
        // #739: Restore deducted balance on Stellar failure
        await this.walletsService.adjustBalance(dto.userId, dto.currency, +totalChecked);
        tx.status = TransactionStatus.FAILED;
        await this.txRepo.save(tx);
        await this.auditService.log({
          userId: dto.userId,
          action: 'transaction.withdrawal.failed_refunded',
          entityType: 'transaction',
          entityId: tx.id,
          after: { refundedAmount: totalChecked, error: (err as Error).message },
        });
        throw err;
      }
    } finally {
      if (!succeeded) await this.releaseLimit(dto.userId, reservedUsd);
    }
  }

  // ---------------------------------------------------------------------------
  // Swap — #741: only write FAILED after all retries; track retryCount
  // #742: fee-before-limit check
  // ---------------------------------------------------------------------------

  async createSwap(dto: SwapDto): Promise<Transaction> {
    if (!(dto.fromAmount > 0)) {
      throw new BadRequestException('Amount must be positive');
    }
    // #1424: compliance gates — a deactivated or frozen account must not move money.
    if (await this.deactivationService.isUserDeactivated(dto.userId)) {
      throw new ForbiddenException('Account has been deactivated. Cannot perform transactions.');
    }
    await this.accountFreezeService?.assertNotFrozen(dto.userId);

    await this.termsService.ensureAccepted(dto.userId);
    const fee = this.feesService.calculateFee(dto.fromAmount);
    const totalChecked = dto.fromAmount + fee.feeAmount; // #742: fee included in limit check
    const reservedUsd = await this.limitService.check(dto.userId, totalChecked, dto.fromCurrency);
    // Give the reserved limit headroom back unless the money actually moved (#1376).
    let succeeded = false;
    try {
      const balance = await this.walletsService.getBalance(dto.userId, dto.fromCurrency);
      if (new Big(String(balance.balance)).lt(totalChecked)) {
        throw new BadRequestException('Insufficient balance including fee');
      }

      // #1058: never trust the client-supplied toAmount — derive it server-side
      // from the same rate source used for previews, so a swap can't be used
      // to mint an arbitrary destination-currency amount.
      // #1421: price from ExchangeRateService instead of a random placeholder.
      // Fee is charged on top of the principal (debited below); the full principal is converted.
      const feeAdjustedAmount = new Big(String(dto.fromAmount));
      let rate: number;
      try {
        const quote = await this.exchangeRateService.getRate(dto.fromCurrency, dto.toCurrency);
        rate = quote.rate;
      } catch (err) {
        this.logger.error(
          `Exchange rate fetch failed for ${dto.fromCurrency}/${dto.toCurrency}`,
          err as Error,
        );
        throw new ServiceUnavailableException('Exchange rate provider unavailable');
      }
      const serverToAmount = Number(feeAdjustedAmount.times(rate).toFixed(8));

      const tx = this.txRepo.create({
        senderId: dto.userId,
        receiverId: dto.userId,
        amount: dto.fromAmount,
        currency: dto.fromCurrency,
        fee: fee.feeAmount,
        reference: dto.reference,
        metadata: { ...dto.metadata, type: 'swap', toAmount: serverToAmount, toCurrency: dto.toCurrency, rate },
        status: TransactionStatus.PENDING,
        pendingTimeoutAt: this.nextPendingTimeoutAt(),
        retryCount: 0,
      });
      await this.txRepo.save(tx);

      await this.walletsService.adjustBalance(dto.userId, dto.fromCurrency, -totalChecked);
      tx.metadata = { ...tx.metadata, debitedAt: new Date().toISOString() };
      await this.txRepo.save(tx);

      let lastError: Error | undefined;

      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
          // Stellar / blockchain swap submission would happen here
          await this.walletsService.adjustBalance(dto.userId, dto.toCurrency, serverToAmount);
          tx.status = TransactionStatus.COMPLETED;
          tx.completedAt = new Date();
          tx.retryCount = attempt;
          await this.txRepo.save(tx);
          await this.feesService.recordFee({
            transactionId: tx.id,
            userId: dto.userId,
            transactionType: 'swap',
            amount: dto.fromAmount,
            feeAmount: fee.feeAmount,
            currency: dto.fromCurrency,
            reason: fee.reason,
          });
          this.events.emit(TransactionEvent.SWAP_COMPLETED, { transactionId: tx.id, userId: dto.userId });
          succeeded = true;
          return tx;
        } catch (err) {
          lastError = err as Error;
          tx.retryCount = attempt + 1;
          // #741: do NOT persist FAILED status on intermediate failures — only log
          this.logger.warn(
            `Swap attempt ${attempt + 1}/${MAX_RETRIES} failed for tx ${tx.id}: ${lastError.message}`,
          );
          // Persist only retryCount, not FAILED status yet
          await this.txRepo.save(tx);
        }
      }

      // All retries exhausted — restore balance, then write FAILED (#741)
      await this.walletsService.adjustBalance(dto.userId, dto.fromCurrency, +totalChecked);
      tx.status = TransactionStatus.FAILED;
      await this.txRepo.save(tx);

      await this.auditService.log({
        userId: dto.userId,
        action: 'transaction.swap.failed_refunded',
        entityType: 'transaction',
        entityId: tx.id,
        after: { retryCount: tx.retryCount, refundedAmount: totalChecked, error: lastError?.message },
      });
      this.events.emit(TransactionEvent.SWAP_FAILED, { transactionId: tx.id, userId: dto.userId });

      throw lastError;
    } finally {
      if (!succeeded) await this.releaseLimit(dto.userId, reservedUsd);
    }
  }

  // ---------------------------------------------------------------------------
  // Swap Preview — #904: indicative exchange rate in preview response
  // ---------------------------------------------------------------------------

  async getSwapPreview(dto: SwapPreviewDto): Promise<SwapPreviewResponse> {
    if (dto.fromAmount <= 0) {
      throw new BadRequestException('Swap amount must be positive');
    }
    if (dto.fromCurrency === dto.toCurrency) {
      throw new BadRequestException('Source and target currencies must differ');
    }

    const fee = this.feesService.calculateFee(dto.fromAmount);
    const feeAdjustedAmount = dto.fromAmount; // fee is charged on top, not deducted from proceeds

    // #1421: indicative rate from the same provider-backed service used for pricing.
    let rate: number;
    try {
      const quote = await this.exchangeRateService.getRate(dto.fromCurrency, dto.toCurrency);
      rate = quote.rate;
    } catch (err) {
      this.logger.error(
        `Exchange rate fetch failed for ${dto.fromCurrency}/${dto.toCurrency}`,
        err as Error,
      );
      throw new ServiceUnavailableException('Exchange rate provider unavailable');
    }
    const toAmount = Number(new Big(String(feeAdjustedAmount)).times(rate).toFixed(8));

    return {
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
      fromAmount: dto.fromAmount,
      toAmount,
      rate,
    };
  }

  // ---------------------------------------------------------------------------
  // Cancel Transaction — #905: cancel PENDING transactions
  // ---------------------------------------------------------------------------

  /**
   * Every transaction the user took part in as a CSV (no row cap). History is
   * read page by page so a large account is exported completely, and all cells
   * go through the shared escaper (quote doubling, formula neutralisation).
   */
  async exportTransactionsCsv(userId: string): Promise<string> {
    const header = ['id', 'reference', 'senderId', 'receiverId', 'amount', 'currency', 'status', 'createdAt'];
    const pageSize = TransactionsService.MAX_LIMIT;
    const rows: CsvValue[][] = [];

    for (let page = 1; ; page += 1) {
      const result = await this.findHistory({ userId, page, limit: pageSize });
      for (const tx of result.items) {
        rows.push([
          tx.id,
          tx.reference,
          tx.senderId,
          tx.receiverId,
          tx.amount,
          tx.currency,
          tx.status,
          tx.createdAt,
        ]);
      }
      // Stop on a short page or once everything reported by the count is read.
      if (result.items.length < pageSize || rows.length >= result.total) break;
    }

    return toCsv(header, rows);
  }

  async createInternalTransfer(dto: { senderId: string; recipientEmail: string; amount: number; currency: string }): Promise<Transaction> {
    const recipientEmail = String(dto.recipientEmail ?? '').trim().toLowerCase();
    const recipient = await this.usersService.findByEmail(recipientEmail);
    if (!recipient) throw new NotFoundException('Recipient not found');
    return this.transfer({
      senderId: dto.senderId,
      receiverId: recipient.id,
      amount: dto.amount,
      currency: dto.currency,
      reference: `int_${randomUUID()}`,
      metadata: { isInternalTransfer: true, recipientEmail },
    });
  }

  async simulateTransaction(dto: { type: string; amount: number; fromCurrency: string; toCurrency?: string }) {
    const fee = this.feesService.calculateFee(dto.amount);
    const estimatedOutput = dto.toCurrency ? Number((dto.amount * 0.985).toFixed(4)) : dto.amount;
    return {
      simulationId: `sim_${Date.now()}`,
      type: dto.type,
      inputAmount: dto.amount,
      estimatedOutput,
      fee: fee.feeAmount,
      estimatedSlippagePct: 0.15,
      route: dto.toCurrency ? [dto.fromCurrency, dto.toCurrency] : [dto.fromCurrency],
      status: 'SIMULATION_SUCCESS',
    };
  }

  async cancelTransaction(id: string): Promise<Transaction> {
    const result = await this.txRepo
      .createQueryBuilder()
      .update(Transaction)
      .set({ status: TransactionStatus.CANCELLED, metadata: () => 'metadata' })
      .where('id = :id AND status = :pending', { id, pending: TransactionStatus.PENDING })
      .execute();

    if (!result.affected || result.affected === 0) {
      const tx = await this.txRepo.findOne({ where: { id } });
      if (!tx) {
        throw new NotFoundException(`Transaction ${id} not found`);
      }
      throw new UnprocessableEntityException(
        `Transaction ${id} cannot be cancelled (current status: ${tx.status})`,
      );
    }

    const tx = await this.findById(id);
    // Transaction has no `type` column; the kind lives in metadata.type.
    const kind =
      typeof tx.metadata?.type === 'string' ? (tx.metadata.type as string) : 'transfer';
    if (tx.metadata && (tx.metadata as any).debitedAt) {
      const total =
        kind === 'withdrawal' || kind === 'swap'
          ? Number(tx.amount) + Number(tx.fee || 0)
          : Number(tx.amount);
      if (kind === 'withdrawal' || kind === 'swap' || kind === 'transfer') {
        await this.dataSource.transaction(async (manager) => {
          await this.walletsService.adjustBalance(tx.senderId, tx.currency, +total, manager, tx.id);
          tx.metadata = { ...(tx.metadata as Record<string, unknown>), debitedAt: undefined };
          await manager.save(tx);
        });
      }
    }

    this.events.emit(TransactionEvent.CANCELLED, {
      transactionId: tx.id,
      senderId: tx.senderId,
    });
    return tx;
  }

  // ---------------------------------------------------------------------------
  // Reverse
  // ---------------------------------------------------------------------------

  async reverseTransaction(
    id: string,
    input: { reversedBy: string; reason: string },
  ): Promise<Transaction> {
    const existing = await this.findById(id);
    if (existing.status !== TransactionStatus.COMPLETED) {
      throw new UnprocessableEntityException(
        `Only COMPLETED transactions can be reversed (current status: ${existing.status})`,
      );
    }

    return this.dataSource.transaction(async (manager) => {
      // Re-load under a pessimistic write lock so concurrent reversals serialise.
      const transaction = await manager.findOne(Transaction, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!transaction) {
        throw new NotFoundException(`Transaction ${id} not found`);
      }
      if (transaction.reversedAt) {
        throw new UnprocessableEntityException(
          'Transaction has already been reversed',
        );
      }

      const type =
        typeof transaction.metadata?.type === 'string' ? transaction.metadata.type : 'transfer';
      const amount = new Big(String(transaction.amount));
      const fee = new Big(String(transaction.fee ?? 0));

      if (type === 'deposit') {
        // Deposit reversal: debit back only the principal — the fee was already
        // collected at deposit time and is not refunded for deposits.
        const principal = amount.minus(fee).lt(0) ? new Big(0) : amount.minus(fee);
        await this.walletsService.adjustBalance(
          transaction.senderId,
          transaction.currency,
          Number(principal.neg().toFixed(8)),
          manager,
        );
      } else if (type === 'withdrawal') {
        // Withdrawal reversal: refund principal + fee (both were debited up-front).
        await this.walletsService.adjustBalance(
          transaction.senderId,
          transaction.currency,
          Number(amount.plus(fee).toFixed(8)),
          manager,
        );
      } else if (type === 'swap') {
        // Swap reversal: credit back the from-currency debit (principal + fee).
        await this.walletsService.adjustBalance(
          transaction.senderId,
          transaction.currency,
          Number(amount.plus(fee).toFixed(8)),
          manager,
        );
        const meta = transaction.metadata as Record<string, unknown>;
        const toCurrency = typeof meta.toCurrency === 'string' ? meta.toCurrency : undefined;
        if (toCurrency && meta.toAmount !== undefined && meta.toAmount !== null) {
          await this.walletsService.adjustBalance(
            transaction.senderId,
            toCurrency,
            Number(new Big(String(meta.toAmount)).neg().toFixed(8)),
            manager,
          );
        }
      } else {
        // transfer (default): keep the original two-leg swap of amounts.
        await this.walletsService.adjustBalance(
          transaction.senderId,
          transaction.currency,
          Number(amount.toFixed(8)),
          manager,
        );
        await this.walletsService.adjustBalance(
          transaction.receiverId,
          transaction.currency,
          Number(amount.neg().toFixed(8)),
          manager,
        );
      }

      const reversal = manager.create(Transaction, {
        senderId: transaction.receiverId,
        receiverId: transaction.senderId,
        amount: transaction.amount,
        currency: transaction.currency,
        fee: 0,
        status: TransactionStatus.REVERSED,
        reference: `${transaction.reference}-reversal`,
        metadata: {
          reversalOf: transaction.id,
          reason: input.reason,
        },
        completedAt: new Date(),
      });
      const savedReversal = await manager.save(Transaction, reversal);

      transaction.status = TransactionStatus.REVERSED;
      transaction.reversedAt = new Date();
      transaction.reversedBy = input.reversedBy;
      transaction.reversalReason = input.reason;
      transaction.reversalTransactionId = savedReversal.id;
      await manager.save(Transaction, transaction);

      const sender = await this.usersService.findById(transaction.senderId);
      const receiver = await this.usersService.findById(transaction.receiverId);

      this.mailService.sendTransactionReversalNotice({
        to: sender.email,
        transactionId: transaction.id,
        reversedBy: input.reversedBy,
        reason: input.reason,
      });
      this.mailService.sendTransactionReversalNotice({
        to: receiver.email,
        transactionId: transaction.id,
        reversedBy: input.reversedBy,
        reason: input.reason,
      });

      await this.auditService.log({
        userId: input.reversedBy,
        action: 'transaction.reversed',
        entityType: 'transaction',
        entityId: transaction.id,
        after: {
          reversalTransactionId: savedReversal.id,
          reason: input.reason,
        },
      });

      this.events.emit(TransactionEvent.REVERSED, {
        transactionId: transaction.id,
        reversalTransactionId: savedReversal.id,
        reversedBy: input.reversedBy,
        reason: input.reason,
        senderId: transaction.senderId,
        receiverId: transaction.receiverId,
        timestamp: new Date(),
      });

      return transaction;
    });
  }

  private readonly transactionComments = new Map<string, Array<{ id: string; authorId: string; text: string; createdAt: Date }>>();

  async addComment(transactionId: string, authorId: string, text: string) {
    await this.findById(transactionId);
    const comment = {
      id: `cmt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      authorId,
      text,
      createdAt: new Date(),
    };
    const list = this.transactionComments.get(transactionId) || [];
    list.push(comment);
    this.transactionComments.set(transactionId, list);
    return comment;
  }

  async getComments(transactionId: string) {
    await this.findById(transactionId);
    return this.transactionComments.get(transactionId) || [];
  }
}
