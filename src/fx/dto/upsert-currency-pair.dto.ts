import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class UpsertCurrencyPairDto {
  @ApiProperty({ example: 'USD' })
  @IsString()
  baseCurrency: string;

  @ApiProperty({ example: 'EUR' })
  @IsString()
  quoteCurrency: string;

  @ApiProperty({
    example: 0.005,
    description: 'Spread as a fraction (0.005 = 0.5%). Must be >= 0 and < 0.2.',
  })
  @IsNumber()
  @Min(0)
  @Max(0.1999)
  spreadPercent: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
