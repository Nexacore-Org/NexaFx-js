import { IsString, IsOptional, MinLength, Matches, IsIn } from 'class-validator';

export class CreateFederationAddressDto {
  @IsString()
  @MinLength(1)
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message: 'Name must contain only alphanumeric characters, dots, hyphens, and underscores',
  })
  name: string;

  @IsString()
  @MinLength(1)
  @Matches(/^[a-zA-Z0-9.-]+$/, {
    message: 'Domain must be a valid hostname',
  })
  domain: string;

  @IsString()
  @MinLength(1)
  @Matches(/^G[A-Z2-7]{55}$/, {
    message: 'stellarAddress must be a valid Stellar G-address',
  })
  stellarAddress: string;

  @IsString()
  @IsOptional()
  memo?: string;

  @IsString()
  @IsOptional()
  @IsIn(['text', 'id', 'hash', 'return'], {
    message: 'memoType must be one of text, id, hash, return',
  })
  memoType?: string;
}
