import { IsDateString, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Max } from 'class-validator';
import { IsSupportedCurrency } from '../../../common/decorators/is-supported-currency.decorator';

export class CreateEscrowDto {
  @IsUUID()
  payeeId!: string;

  @IsNumber({ maxDecimalPlaces: 8 })
  @IsPositive()
  @Max(1_000_000_000)
  amount!: number;

  @IsString()
  @IsSupportedCurrency()
  currency!: string;

  @IsOptional()
  @IsDateString()
  releaseAfter?: string;
}
