import { IsEnum, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../common/dtos/pagination-query.dto';
import { AmlRiskLevel } from '../aml-screening.entity';

export class ListScreeningsQueryDto extends PaginationDto {
  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsEnum(AmlRiskLevel)
  riskLevel?: AmlRiskLevel;
}
