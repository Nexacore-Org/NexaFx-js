import { IsNotEmpty, IsNumber, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { IsNotZero } from '../../common/validators/is-not-zero.decorator';

const MAX_ADJUSTMENT = 1_000_000;

export class AdjustBalanceDto {
  @IsUUID()
  accountId!: string;

  @IsString()
  @Length(3, 3)
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsNumber()
  @IsNotZero()
  @Min(-MAX_ADJUSTMENT)
  @Max(MAX_ADJUSTMENT)
  delta!: number;

  @IsString()
  @IsNotEmpty()
  @Length(3, 200)
  reason!: string;
}
