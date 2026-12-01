import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { EscrowStatus } from '../entities/escrow-hold.entity';

export enum EscrowListRole {
  PAYER = 'payer',
  PAYEE = 'payee',
}

export class ListEscrowDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @IsEnum(EscrowStatus)
  status?: EscrowStatus;

  @IsOptional()
  @IsEnum(EscrowListRole)
  role?: EscrowListRole;
}
