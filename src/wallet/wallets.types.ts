export interface WalletBalance {
  id?: string;
  accountId: string;
  currency: string;
  balance: number;
  label?: string;
  color?: string;
  isPrimary?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}
