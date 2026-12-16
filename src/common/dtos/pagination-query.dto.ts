import { IsOptional, IsInt, Min, Max, IsString, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class PaginationDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'ASC' })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC' = 'ASC';

  get take(): number {
    return this.limit ?? 20;
  }

  get offset(): number {
    return ((this.page ?? 1) - 1) * this.take;
  }
}

/** Defensive clamp for services that are also called outside a validated request. */
export function clampPaging(page?: number, limit?: number): { page: number; limit: number } {
  return {
    page: Math.max(1, Math.floor(Number(page)) || 1),
    limit: Math.min(100, Math.max(1, Math.floor(Number(limit)) || 20)),
  };
}
