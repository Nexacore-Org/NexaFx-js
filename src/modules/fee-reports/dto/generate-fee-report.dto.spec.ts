import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GenerateFeeReportDto } from './generate-fee-report.dto';

describe('GenerateFeeReportDto', () => {
  it('accepts a valid payload and rejects an invalid one', async () => {
    await expect(validate(plainToInstance(GenerateFeeReportDto, { period: 'daily' }))).resolves.toHaveLength(0);
    await expect(validate(plainToInstance(GenerateFeeReportDto, { period: 'hourly' }))).resolves.not.toHaveLength(0);
  });
});
