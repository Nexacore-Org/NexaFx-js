import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class ProcessAutoSweepDto {
  @ApiProperty({ example: 'USDC' })
  @IsString()
  @Matches(/^[A-Za-z]{3,5}$/, { message: 'currency must be a currency code' })
  currency!: string;
}
