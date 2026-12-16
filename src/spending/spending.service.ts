import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, LessThanOrEqual, MoreThanOrEqual, FindOptionsWhere } from 'typeorm';
import Big from 'big.js';
import { SpendingCategoryEntity } from './entities/spending-category.entity';
import { SpendingEntryEntity } from './entities/spending-entry.entity';
import { CreateSpendingCategoryDto } from './dto/create-spending-category.dto';
import { CreateSpendingEntryDto } from './dto/create-spending-entry.dto';
import { QuerySpendingEntriesDto } from './dto/query-spending-entries.dto';
import { QuerySpendingSummaryDto } from './dto/query-spending-summary.dto';

@Injectable()
export class SpendingService {
  constructor(
    @InjectRepository(SpendingCategoryEntity)
    private readonly categoryRepo: Repository<SpendingCategoryEntity>,
    @InjectRepository(SpendingEntryEntity)
    private readonly entryRepo: Repository<SpendingEntryEntity>,
  ) {}

  async createCategory(userId: string, dto: CreateSpendingCategoryDto): Promise<SpendingCategoryEntity> {
    const category = this.categoryRepo.create({ userId, ...dto });
    return this.categoryRepo.save(category);
  }

  async getCategories(userId: string): Promise<SpendingCategoryEntity[]> {
    return this.categoryRepo.find({ where: { userId }, order: { name: 'ASC' } });
  }

  async deleteCategory(userId: string, categoryId: string): Promise<void> {
    const category = await this.categoryRepo.findOne({ where: { id: categoryId, userId } });
    if (!category) throw new NotFoundException('Category not found');
    await this.categoryRepo.remove(category);
  }

  async createEntry(userId: string, dto: CreateSpendingEntryDto): Promise<SpendingEntryEntity> {
    if (dto.categoryId) {
      const category = await this.categoryRepo.findOne({
        where: { id: dto.categoryId, userId },
      });
      if (!category) {
        throw new NotFoundException('Category not found');
      }
    }

    // Note: no transaction repo is injected into this module, so we cannot
    // cheaply verify that dto.transactionId belongs to the caller without
    // adding heavier wiring. That check is left as a follow-up.
    const entry = this.entryRepo.create({
      userId,
      transactionId: dto.transactionId,
      categoryId: dto.categoryId,
      amount: dto.amount,
      description: dto.description,
      date: new Date(dto.date),
    });
    return this.entryRepo.save(entry);
  }

  async getEntries(userId: string, query: QuerySpendingEntriesDto = {}) {
    const { page = 1, limit = 20, startDate, endDate } = query;
    const start = startDate ? new Date(startDate) : undefined;
    const end = endDate ? new Date(endDate) : undefined;
    assertOrdered(start, end);

    const where: FindOptionsWhere<SpendingEntryEntity> = { userId };
    if (start && end) where.date = Between(start, end);
    else if (start) where.date = MoreThanOrEqual(start);
    else if (end) where.date = LessThanOrEqual(end);

    const [data, total] = await this.entryRepo.findAndCount({
      where,
      order: { date: 'DESC', id: 'DESC' },
      relations: ['category'],
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      success: true,
      data,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getSummary(userId: string, query: QuerySpendingSummaryDto) {
    const { period = 'month', startDate: rawStart, endDate: rawEnd } = query;

    let start: Date;
    let end: Date;

    if (rawStart && rawEnd) {
      start = new Date(rawStart);
      end = new Date(rawEnd);
    } else {
      end = new Date();
      start = new Date();
      if (period === 'week') {
        start.setDate(start.getDate() - 7);
      } else if (period === 'month') {
        start.setMonth(start.getMonth() - 1);
      } else if (period === 'year') {
        start.setFullYear(start.getFullYear() - 1);
      }
    }

    assertOrdered(start, end);

    // Aggregated in the database so memory does not grow with the number of entries.
    const rows = await this.entryRepo
      .createQueryBuilder('e')
      .leftJoin('e.category', 'c')
      .select('e.categoryId', 'categoryId')
      .addSelect('c.name', 'name')
      .addSelect('c.color', 'color')
      .addSelect('SUM(e.amount)', 'total')
      .addSelect('COUNT(*)', 'count')
      .where('e.userId = :userId', { userId })
      .andWhere('e.date BETWEEN :start AND :end', { start, end })
      .groupBy('e.categoryId')
      .addGroupBy('c.name')
      .addGroupBy('c.color')
      .getRawMany<{ categoryId: string | null; name: string | null; color: string | null; total: string; count: string }>();

    // SpendingEntryEntity has no currency column yet, so everything is USD.
    const sum = rows.reduce((acc, row) => acc.plus(row.total), new Big(0));
    const categoryBreakdown = rows
      .map((row) => ({
        categoryId: row.categoryId ?? 'uncategorized',
        name: row.name ?? 'Uncategorized',
        color: row.color ?? '#6B7280',
        total: Number(new Big(row.total).toString()),
        count: Number(row.count),
      }))
      .sort((a, b) => b.total - a.total);

    return {
      success: true,
      data: {
        period,
        startDate: start,
        endDate: end,
        totalSpent: Number(sum.toString()),
        byCurrency: (rows.length > 0 ? { USD: sum.toString() } : {}) as Record<string, string>,
        transactionCount: categoryBreakdown.reduce((n, c) => n + c.count, 0),
        categoryBreakdown,
      },
    };
  }
}

function assertOrdered(start?: Date, end?: Date): void {
  if (start && end && start > end) {
    throw new BadRequestException('startDate must not be after endDate');
  }
}
