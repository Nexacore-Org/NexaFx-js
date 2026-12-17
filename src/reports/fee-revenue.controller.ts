import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { FeeRecord } from '../fees/fee-record.entity';
import { FeeRevenueQueryDto } from './dto/fee-revenue-query.dto';

interface CurrencyTotal {
  currency: string;
  amount: string;
  transactionCount: number;
}

interface DailyTotal {
  date: string;
  currency: string;
  amount: string;
  transactionCount: number;
}

interface TypeTotal {
  transactionType: string;
  currency: string;
  amount: string;
  transactionCount: number;
}

@Controller('admin/reports')
@UseGuards(AdminRoleGuard)
export class FeeRevenueController {
  constructor(
    @InjectRepository(FeeRecord)
    private readonly feeRecordRepository: Repository<FeeRecord>,
  ) {}

  @Get('fee-revenue')
  async getFeeRevenue(@Query() query: FeeRevenueQueryDto) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

    const rangeMs = to.getTime() - from.getTime();
    const previousTo = new Date(from.getTime() - 1);
    const previousFrom = new Date(previousTo.getTime() - rangeMs);

    const baseQuery = () => {
      const qb = this.feeRecordRepository
        .createQueryBuilder('fee')
        .where('fee.createdAt >= :from AND fee.createdAt <= :to', { from, to });
      if (query.currency) {
        qb.andWhere('fee.currency = :currency', { currency: query.currency });
      }
      if (query.transactionType) {
        qb.andWhere('fee.transactionType = :transactionType', {
          transactionType: query.transactionType,
        });
      }
      return qb;
    };

    const totalsRaw = await baseQuery()
      .select('fee.currency', 'currency')
      .addSelect('COALESCE(SUM(fee.amount), 0)', 'amount')
      .addSelect('COUNT(*)', 'transactionCount')
      .groupBy('fee.currency')
      .getRawMany<{ currency: string; amount: string; transactionCount: string }>();

    const totals: CurrencyTotal[] = totalsRaw.map((row) => ({
      currency: row.currency,
      amount: row.amount,
      transactionCount: Number(row.transactionCount),
    }));

    const dailyRaw = await baseQuery()
      .select('DATE(fee.createdAt)', 'date')
      .addSelect('fee.currency', 'currency')
      .addSelect('COALESCE(SUM(fee.amount), 0)', 'amount')
      .addSelect('COUNT(*)', 'transactionCount')
      .groupBy('DATE(fee.createdAt)')
      .addGroupBy('fee.currency')
      .orderBy('DATE(fee.createdAt)', 'ASC')
      .getRawMany<{
        date: string;
        currency: string;
        amount: string;
        transactionCount: string;
      }>();

    const daily: DailyTotal[] = dailyRaw.map((row) => ({
      date: row.date,
      currency: row.currency,
      amount: row.amount,
      transactionCount: Number(row.transactionCount),
    }));

    const typeRaw = await baseQuery()
      .select('fee.transactionType', 'transactionType')
      .addSelect('fee.currency', 'currency')
      .addSelect('COALESCE(SUM(fee.amount), 0)', 'amount')
      .addSelect('COUNT(*)', 'transactionCount')
      .groupBy('fee.transactionType')
      .addGroupBy('fee.currency')
      .getRawMany<{
        transactionType: string;
        currency: string;
        amount: string;
        transactionCount: string;
      }>();

    const byType: TypeTotal[] = typeRaw.map((row) => ({
      transactionType: row.transactionType,
      currency: row.currency,
      amount: row.amount,
      transactionCount: Number(row.transactionCount),
    }));

    const previousRaw = await this.feeRecordRepository
      .createQueryBuilder('fee')
      .select('fee.currency', 'currency')
      .addSelect('COALESCE(SUM(fee.amount), 0)', 'amount')
      .where('fee.createdAt >= :from AND fee.createdAt <= :to', {
        from: previousFrom,
        to: previousTo,
      })
      .andWhere(query.currency ? 'fee.currency = :currency' : '1=1', {
        currency: query.currency,
      })
      .andWhere(
        query.transactionType
          ? 'fee.transactionType = :transactionType'
          : '1=1',
        { transactionType: query.transactionType },
      )
      .groupBy('fee.currency')
      .getRawMany<{ currency: string; amount: string }>();

    const previousByCurrency = new Map(
      previousRaw.map((row) => [row.currency, row.amount]),
    );

    const comparison = totals.map((total) => {
      const previous = previousByCurrency.get(total.currency) ?? '0';
      const current = BigInt(total.amount);
      const prev = BigInt(previous);
      let change = '0%';
      if (prev > 0n) {
        const pct = ((current - prev) * 100n) / prev;
        change = `${pct >= 0n ? '+' : ''}${pct.toString()}%`;
      } else if (current > 0n) {
        change = '+100%';
      }
      return {
        currency: total.currency,
        currentAmount: total.amount,
        previousAmount: previous,
        change,
      };
    });

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals,
      daily,
      byType,
      comparison,
    };
  }
}
