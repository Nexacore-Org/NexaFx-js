import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AutoSweepConfigDto {
  @ApiProperty() threshold!: number;
  @ApiProperty() coldStorageAddress!: string;
}

export class AutoSweepResultDto {
  @ApiProperty() swept!: boolean;
  @ApiPropertyOptional() reason?: string;
  @ApiPropertyOptional() sweepAmount?: string;
  @ApiPropertyOptional() coldStorageAddress?: string;
  @ApiPropertyOptional() remainingBalance?: number;
  @ApiPropertyOptional() transactionId?: string;
}

export class CustomizedWalletDto {
  @ApiProperty() id!: string;
  @ApiProperty() accountId!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() balance!: number;
  @ApiPropertyOptional() label?: string;
  @ApiPropertyOptional() color?: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}
