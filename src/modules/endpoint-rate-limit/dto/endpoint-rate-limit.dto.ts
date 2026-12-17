import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const MAX_REQUESTS_LIMIT = 100_000;
export const MIN_WINDOW_MS = 1000;
export const MAX_WINDOW_MS = 86_400_000;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export class CreateEndpointRateLimitDto {
  @ApiProperty({ example: '/api/v1/auth/login' })
  @IsString()
  @Matches(/^\//, { message: 'endpoint must start with /' })
  @MaxLength(255)
  endpoint!: string;

  @ApiProperty({ enum: METHODS })
  @IsString()
  @IsIn(METHODS)
  method!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_REQUESTS_LIMIT })
  @IsInt()
  @Min(1)
  @Max(MAX_REQUESTS_LIMIT)
  maxRequests!: number;

  @ApiProperty({ minimum: MIN_WINDOW_MS, maximum: MAX_WINDOW_MS })
  @IsInt()
  @Min(MIN_WINDOW_MS)
  @Max(MAX_WINDOW_MS)
  windowMs!: number;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Let requests through when Redis is unavailable',
  })
  @IsBoolean()
  @IsOptional()
  failOpen?: boolean;
}

export class UpdateEndpointRateLimitDto {
  @ApiPropertyOptional({ example: '/api/v1/auth/login' })
  @IsOptional()
  @IsString()
  @Matches(/^\//, { message: 'endpoint must start with /' })
  @MaxLength(255)
  endpoint?: string;

  @ApiPropertyOptional({ enum: METHODS })
  @IsOptional()
  @IsString()
  @IsIn(METHODS)
  method?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_REQUESTS_LIMIT })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_REQUESTS_LIMIT)
  maxRequests?: number;

  @ApiPropertyOptional({ minimum: MIN_WINDOW_MS, maximum: MAX_WINDOW_MS })
  @IsOptional()
  @IsInt()
  @Min(MIN_WINDOW_MS)
  @Max(MAX_WINDOW_MS)
  windowMs?: number;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Let requests through when Redis is unavailable',
  })
  @IsBoolean()
  @IsOptional()
  failOpen?: boolean;
}
