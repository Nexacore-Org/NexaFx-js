import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { clampPaging, PaginationDto } from './pagination-query.dto';

const errors = (input: object) => validateSync(plainToInstance(PaginationDto, input));

describe('PaginationDto', () => {
  it.each([{ limit: '101' }, { limit: '0' }, { page: '0' }, { page: 'abc' }])('rejects %o', (input) => {
    expect(errors(input).length).toBeGreaterThan(0);
  });

  it('applies defaults and computes offset/take', () => {
    const dto = plainToInstance(PaginationDto, { page: '3' });
    expect([dto.take, dto.offset]).toEqual([20, 40]);
  });

  it('clamps values from unvalidated callers', () => {
    expect(clampPaging(-5, 1_000_000)).toEqual({ page: 1, limit: 100 });
    expect(clampPaging(NaN, NaN)).toEqual({ page: 1, limit: 20 });
  });
});
