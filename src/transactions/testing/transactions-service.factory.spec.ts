import { TransactionsService } from '../transactions.service';
import { makeTransactionsService } from './transactions-service.factory';

describe('makeTransactionsService', () => {
  it('supplies every constructor parameter', () => {
    const service = makeTransactionsService() as unknown as Record<string, unknown>;
    const params: unknown[] = Reflect.getMetadata('design:paramtypes', TransactionsService);
    const injected = Object.keys(service).filter((key) => key !== 'logger');

    expect(injected).toHaveLength(params.length);
    for (const key of injected) expect(service[key]).toBeDefined();
  });
});
