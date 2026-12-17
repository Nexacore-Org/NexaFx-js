import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { UsersService } from '../users/users.service';
import { LedgerEntry, LedgerEntryType } from './ledger-entry.entity';

export interface CreateLedgerEntryDto {
  userId: string;
  transactionId?: string;
  type: LedgerEntryType;
  amount: number;
  currency: string;
  balanceAfter: number;
  description?: string;
}

export interface LedgerBalanceSummary {
  userId: string;
  currency: string;
  balanceAfter: number;
  netAmount: number;
}

@Injectable()
export class LedgerService {
  constructor(
    @InjectRepository(LedgerEntry)
    private readonly ledgerRepo: Repository<LedgerEntry>,
    private readonly usersService: UsersService,
  ) {}

  async recordEntry(dto: CreateLedgerEntryDto, manager?: EntityManager): Promise<LedgerEntry> {
    // #1427: when the caller supplies a manager, write through it so the ledger
    // entry commits/rolls back with the caller's transaction — and skip the
    // extra users lookup while the wallet row is held under lock.
    if (manager) {
      const repo = manager.getRepository(LedgerEntry);
      const entry = repo.create({
        ...dto,
        transactionId: dto.transactionId ?? null,
        description: dto.description ?? null,
      });
      return repo.save(entry);
    }
    await this.usersService.findById(dto.userId);
    const entry = this.ledgerRepo.create({
      ...dto,
      transactionId: dto.transactionId ?? null,
      description: dto.description ?? null,
    });
    return this.ledgerRepo.save(entry);
  }

  /**
   * #1706: single balance-derivation routine shared by the nightly
   * reconciliation and ledger-verification jobs. For each (userId, currency)
   * it returns the latest `balanceAfter` and the net sum of credits minus
   * debits, computed in SQL grouped by account/currency so callers can page
   * wallets without an N+1 query per wallet.
   */
  async deriveBalancesForUsers(
    userIds: string[],
    manager?: EntityManager,
  ): Promise<LedgerBalanceSummary[]> {
    if (userIds.length === 0) return [];
    const repo = manager ? manager.getRepository(LedgerEntry) : this.ledgerRepo;

    const latestRows = await repo
      .createQueryBuilder('le')
      .select('le.userId', 'userId')
      .addSelect('le.currency', 'currency')
      .addSelect('le.balanceAfter', 'balanceAfter')
      .where('le.userId IN (:...userIds)', { userIds })
      .distinctOn(['le.userId', 'le.currency'])
      .orderBy('le.userId', 'ASC')
      .addOrderBy('le.currency', 'ASC')
      .addOrderBy('le.createdAt', 'DESC')
      .addOrderBy('le.id', 'DESC')
      .getRawMany<{ userId: string; currency: string; balanceAfter: string }>();

    const netRows = await repo
      .createQueryBuilder('le')
      .select('le.userId', 'userId')
      .addSelect('le.currency', 'currency')
      .addSelect(
        "SUM(CASE WHEN le.type = :credit THEN le.amount ELSE -le.amount END)",
        'netAmount',
      )
      .where('le.userId IN (:...userIds)', { userIds })
      .setParameter('credit', LedgerEntryType.CREDIT)
      .groupBy('le.userId')
      .addGroupBy('le.currency')
      .getRawMany<{ userId: string; currency: string; netAmount: string }>();

    const netByKey = new Map<string, number>();
    for (const row of netRows) {
      netByKey.set(`${row.userId}:${row.currency}`, Number(row.netAmount ?? 0));
    }

    return latestRows.map((row) => ({
      userId: row.userId,
      currency: row.currency,
      balanceAfter: Number(row.balanceAfter ?? 0),
      netAmount: netByKey.get(`${row.userId}:${row.currency}`) ?? 0,
    }));
  }

  async findByUser(
    userId: string,
    opts: { page?: number; limit?: number } = {},
  ): Promise<{ data: LedgerEntry[]; meta: { page: number; limit: number; total: number } }> {
    const page = Math.max(1, Number(opts.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(opts.limit) || 20));
    const [data, total] = await this.ledgerRepo.findAndCount({
      where: { userId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, meta: { page, limit, total } };
  }

  async findById(id: string): Promise<LedgerEntry> {
    const entry = await this.ledgerRepo.findOne({ where: { id } });
    if (!entry) throw new NotFoundException(`Ledger entry ${id} not found`);
    return entry;
  }
}
