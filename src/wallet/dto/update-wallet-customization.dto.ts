import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

export class UpdateWalletCustomizationDto {
  // ValidateIf rather than IsOptional: an explicit null is not allowed.
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  label?: string;

  @ApiPropertyOptional({ example: '#aabbcc' })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^#[0-9a-f]{6}$/i, { message: 'color must be a hex color' })
  color?: string;
}
