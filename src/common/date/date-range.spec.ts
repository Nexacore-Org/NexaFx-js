import { BadRequestException } from '@nestjs/common';
import { addDays, addMonthsClamped, resolvePeriod } from './date-range';

const d = (iso: string) => new Date(iso);

describe('addMonthsClamped', () => {
  it.each([
    ['2026-01-31T10:00:00Z', 1, '2026-02-28T10:00:00Z'],
    ['2028-01-31T10:00:00Z', 1, '2028-02-29T10:00:00Z'],
    ['2026-03-31T00:00:00Z', -1, '2026-02-28T00:00:00Z'],
    ['2028-02-29T00:00:00Z', 12, '2029-02-28T00:00:00Z'],
    ['2026-12-15T00:00:00Z', 1, '2027-01-15T00:00:00Z'],
  ])('%s %i months is %s', (from, months, expected) => {
    expect(addMonthsClamped(d(from), months)).toEqual(d(expected));
  });
});

describe('resolvePeriod', () => {
  it('keeps a day at 24 hours across a DST change', () => {
    const end = d('2026-03-29T12:00:00Z');
    expect(end.getTime() - addDays(end, -1).getTime()).toBe(86_400_000);
  });

  it.each([
    { startStr: '2026-02-02', endStr: '2026-02-01' },
    { startStr: 'nope' },
    { endStr: 'nope' },
  ])('rejects %j', (range) => {
    expect(() => resolvePeriod('month', new Date(), range)).toThrow(
      BadRequestException,
    );
  });
});
