import { resolvePeriod } from '../../../common/date/date-range';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Big from 'big.js';
import { FeeReportEntity, FeeReportPeriod } from '../entities/fee-report.entity';
import { FeeRecord } from '../../../fees/fee-record.entity';
import { GenerateFeeReportDto } from '../dto/generate-fee-report.dto';
import { ListFeeReportsDto } from '../dto/list-fee-reports.dto';

@Injectable()
export class FeeReportsService {
  constructor(
    @InjectRepository(FeeReportEntity)
    private readonly feeReportRepo: Repository<FeeReportEntity>,
    @InjectRepository(FeeRecord)
    private readonly feeRecordRepo: Repository<FeeRecord>,
  ) {}

  async findAll(userId: string, dto: ListFeeReportsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const qb = this.feeReportRepo
      .createQueryBuilder('fr')
      .where('fr.userId = :userId', { userId })
      .orderBy('fr.generatedAt', 'DESC');

    if (dto.period) {
      qb.andWhere('fr.period = :period', { period: dto.period });
    }

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data, total, page, limit };
  }

  async generate(userId: string, dto: GenerateFeeReportDto): Promise<FeeReportEntity> {
    const { startDate, endDate } = resolvePeriod(dto.period, new Date(), {
      startStr: dto.startDate,
      endStr: dto.endDate,
    });

    const results = await this.feeRecordRepo
      .createQueryBuilder('f')
      .select('f.currency', 'currency')
      .addSelect('SUM(f.feeAmount)', 'total')
      .where('f.userId = :userId', { userId })
      .andWhere('f.createdAt BETWEEN :startDate AND :endDate', { startDate, endDate })
      .groupBy('f.currency')
      .getRawMany();

    // Per-currency totals kept as exact 8dp strings; never sum across currencies.
    const feeBreakdown: Record<string, string> = {};
    for (const r of results) {
      feeBreakdown[r.currency] = new Big(r.total || 0).toFixed(8);
    }
    const currencies = Object.keys(feeBreakdown);
    // A scalar total is only meaningful when there is a single currency.
    const totalFees = currencies.length === 1 ? Number(feeBreakdown[currencies[0]]) : 0;

    const report = this.feeReportRepo.create({
      userId,
      period: dto.period,
      startDate,
      endDate,
      totalFees,
      feeBreakdown: feeBreakdown as unknown as Record<string, number>,
      generatedAt: new Date(),
    });

    return this.feeReportRepo.save(report);
  }
}
