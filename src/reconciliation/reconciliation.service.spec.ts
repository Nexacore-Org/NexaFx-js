import { DataSource, Repository } from 'typeorm';
import { ReconciliationService } from './reconciliation.service';
import { Transaction } from '../transactions/transaction.entity';
import { WalletBalanceEntity } from '../wallet/wallet-balance.entity';

describe('ReconciliationService', () => {
  let txRepo: { find: jest.Mock };
  let walletRepo: { find: jest.Mock; findOneBy: jest.Mock };
  let dataSource: { query: jest.Mock };
  let service: ReconciliationService;

  beforeEach(() => {
    txRepo = { find: jest.fn().mockResolvedValue([]) };
    walletRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOneBy: jest.fn().mockResolvedValue(null),
    };
    dataSource = { query: jest.fn().mockResolvedValue([]) };

    service = new ReconciliationService(
      txRepo as unknown as Repository<Transaction>,
      walletRepo as unknown as Repository<WalletBalanceEntity>,
      dataSource as unknown as DataSource,
    );
  });

  it('breaks cleanly when the first page of wallets is empty', async () => {
    walletRepo.find.mockResolvedValueOnce([]);

    await expect(service.reconcileAll()).resolves.toBeUndefined();
    expect(walletRepo.find).toHaveBeenCalledTimes(1);
    expect(walletRepo.findOneBy).not.toHaveBeenCalled();
  });

  it('breaks cleanly when a full page is followed by an empty page', async () => {
    const fullPage = Array.from({ length: 500 }, (_, i) => ({
      id: `w-${String(i).padStart(4, '0')}`,
      accountId: `acc-${i}`,
      currency: 'USD',
      balance: 0,
    }));
    walletRepo.find.mockResolvedValueOnce(fullPage).mockResolvedValueOnce([]);

    await expect(service.reconcileAll()).resolves.toBeUndefined();
    expect(walletRepo.find).toHaveBeenCalledTimes(2);
    expect(walletRepo.findOneBy).toHaveBeenCalledTimes(500);
  });
});
