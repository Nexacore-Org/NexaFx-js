import { Transform } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsOptional, IsString } from 'class-validator';
import { TransactionStatus } from '../../transactions/transaction.entity';

export class ExportTransactionsDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsIn(['csv'])
  format!: 'csv';

  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z]{3,10}$/)
  currency?: string;
}

export interface ExportTransactionsJobData extends ExportTransactionsDto {
  requestedByEmail: string;
}
