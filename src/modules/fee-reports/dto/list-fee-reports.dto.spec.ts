import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListFeeReportsDto } from './list-fee-reports.dto';

describe('ListFeeReportsDto', () => {
  it('accepts a valid payload and rejects an invalid one', async () => {
    await expect(validate(plainToInstance(ListFeeReportsDto, { page: '2' }))).resolves.toHaveLength(0);
    await expect(validate(plainToInstance(ListFeeReportsDto, { limit: '500' }))).resolves.not.toHaveLength(0);
  });
});
