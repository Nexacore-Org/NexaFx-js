import { ApiProperty } from '@nestjs/swagger';
import { User } from '../../users/user.entity';

/** Allow-listed shape of a user as returned by admin write routes; never carries credentials. */
export class AdminUserViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty() lastName!: string;
  @ApiProperty() role!: User['role'];
  @ApiProperty() isActive!: boolean;
  @ApiProperty() kycStatus!: User['kycStatus'];
  @ApiProperty() updatedAt!: Date;
}

export function toAdminUserView(user: User): AdminUserViewDto {
  const { id, email, firstName, lastName, role, isActive, kycStatus, updatedAt } = user;
  return { id, email, firstName, lastName, role, isActive, kycStatus, updatedAt };
}
