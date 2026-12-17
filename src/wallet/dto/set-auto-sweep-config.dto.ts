import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsString, Matches, Min } from 'class-validator';

export class SetAutoSweepConfigDto {
  @ApiProperty({ example: 1000, minimum: 0 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  threshold!: number;

  @ApiProperty({ description: 'Stellar public key (G...), 56 characters' })
  @IsString()
  @Matches(/^G[A-Z2-7]{55}$/, {
    message: 'coldStorageAddress must be a Stellar public key',
  })
  coldStorageAddress!: string;
}
