import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Job } from 'bull';
import { once } from 'events';
import { createWriteStream, WriteStream } from 'fs';
import { rm } from 'fs/promises';
import { finished } from 'stream/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Repository } from 'typeorm';
import { Transaction } from '../../transactions/transaction.entity';
import { MailService } from '../../mail/mail.service';
import { ExportStorageService } from './export-storage.service';
import { toCsvRow } from '../../common/csv/csv.util';
import { ExportTransactionsJobData } from '../dto/export-transactions.dto';

const BATCH_SIZE = 1000;
const CSV_HEADER =
  'id,senderId,receiverId,amount,currency,fee,status,reference,receiptNumber,createdAt';

@Processor('admin-exports')
export class AdminExportsProcessor {
  private readonly logger = new Logger(AdminExportsProcessor.name);

  constructor(
    @InjectRepository(Transaction)
    private readonly txRepo: Repository<Transaction>,
    private readonly storage: ExportStorageService,
    private readonly mailService: MailService,
  ) {}

  @Process('export-transactions')
  async handle(
    job: Job<ExportTransactionsJobData>,
  ): Promise<{ downloadUrl: string; expiresAt: Date }> {
    const { from, to, status, currency, requestedByEmail } = job.data;
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      throw new Error(`Export job ${job.id} has an invalid date range`);
    }

    const tmpPath = join(tmpdir(), `export-${job.id}.csv`);
    const out = createWriteStream(tmpPath);
    // Settles on finish or on the first stream error, so ENOSPC/EACCES fail
    // the job instead of crashing the worker as an unhandled 'error' event.
    const written = finished(out);
    written.catch(() => undefined);

    try {
      return await this.writeExport(job, out, written, tmpPath, {
        fromDate,
        toDate,
        status,
        currency,
        requestedByEmail,
      });
    } catch (error) {
      out.destroy();
      await rm(tmpPath, { force: true });
      throw error;
    }
  }

  /** Waits for the buffer to drain so a slow disk cannot exhaust memory. */
  private async write(out: WriteStream, chunk: string): Promise<void> {
    if (out.errored) throw out.errored;
    if (!out.write(chunk)) await once(out, 'drain');
  }

  private async writeExport(
    job: Job<ExportTransactionsJobData>,
    out: WriteStream,
    written: Promise<void>,
    tmpPath: string,
    filter: {
      fromDate: Date;
      toDate: Date;
      status?: ExportTransactionsJobData['status'];
      currency?: ExportTransactionsJobData['currency'];
      requestedByEmail: ExportTransactionsJobData['requestedByEmail'];
    },
  ): Promise<{ downloadUrl: string; expiresAt: Date }> {
    const { fromDate, toDate, status, currency, requestedByEmail } = filter;
    await this.write(out, CSV_HEADER + '\n');
    out.write(CSV_HEADER + '\r\n');

    // Snapshot the upper bound so rows inserted during a long export cannot
    // shift or extend the result, then page with a keyset on (createdAt, id):
    // OFFSET paging over a non-unique createdAt can duplicate or skip rows.
    const jobStartedAt = new Date();
    const upperBound = new Date(Math.min(toDate.getTime(), jobStartedAt.getTime()));

    let cursor: { createdAt: Date; id: string } | null = null;
    let count = 0;
    for (;;) {
      const qb = this.txRepo
        .createQueryBuilder('t')
        .where('t.createdAt >= :from', { from: fromDate })
        .andWhere('t.createdAt <= :to', { to: upperBound });
      if (status) qb.andWhere('t.status = :status', { status });
      if (currency) qb.andWhere('t.currency = :currency', { currency });
      if (cursor) {
        qb.andWhere('(t.createdAt > :cAt OR (t.createdAt = :cAt AND t.id > :cId))', {
          cAt: cursor.createdAt,
          cId: cursor.id,
        });
      }
      qb.orderBy('t.createdAt', 'ASC').addOrderBy('t.id', 'ASC').take(BATCH_SIZE);

      const batch = await qb.getMany();
      if (batch.length === 0) break;

      for (const tx of batch) {
        await this.write(
          out,
          [
        out.write(
          toCsvRow([
            tx.id,
            tx.senderId,
            tx.receiverId,
            tx.amount,
            tx.currency,
            tx.fee,
            tx.status,
            tx.reference,
            tx.receiptNumber,
            tx.createdAt,
          ]) + '\r\n',
        );
      }

      count += batch.length;
      const last = batch[batch.length - 1];
      if (!last) break;
      cursor = { createdAt: last.createdAt, id: last.id };
      await job.progress(count);
      if (batch.length < BATCH_SIZE) break;
    }

    out.end();
    await written;

    const { downloadUrl, expiresAt } = this.storage.store(
      tmpPath,
      String(job.id),
      'csv',
    );

    this.mailService.notifyExportReady({
      to: requestedByEmail,
      downloadUrl,
      rowCount: count,
    });

    this.logger.log(`Export job ${job.id} ready: ${count} transactions`);
    return { downloadUrl, expiresAt };
  }
}
