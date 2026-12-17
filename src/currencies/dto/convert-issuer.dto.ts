import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsPositive, IsString, Matches } from 'class-validator';

const ISSUER = /^G[A-Z2-7]{55}$/;

export class ConvertIssuerDto {
  @ApiProperty({ example: 'USDC', description: 'Stellar asset code' })
  @IsString()
  @Matches(/^[A-Za-z0-9]{1,12}$/)
  code!: string;

  @ApiProperty({ description: 'Current issuer public key' })
  @IsString()
  @Matches(ISSUER, { message: 'fromIssuer must be a Stellar public key' })
  fromIssuer!: string;

  @ApiProperty({ description: 'Target issuer public key' })
  @IsString()
  @Matches(ISSUER, { message: 'toIssuer must be a Stellar public key' })
  toIssuer!: string;

  @ApiProperty({ example: 100 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @IsPositive()
  amount!: number;
}
