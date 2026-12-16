import { BadRequestException } from '@nestjs/common';

export type Period =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'week'
  | 'month'
  | 'year';

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

/** UTC month arithmetic that stops at month end: Jan 31 + 1 is Feb 28/29. */
export function addMonthsClamped(date: Date, months: number): Date {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function parse(value: string, name: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${name} is not a valid date`);
  }
  return date;
}

function periodStart(period: Period, end: Date): Date {
  switch (period) {
    case 'daily':
      return addDays(end, -1);
    case 'weekly':
    case 'week':
      return addDays(end, -7);
    case 'monthly':
    case 'month':
      return addMonthsClamped(end, -1);
    case 'year':
      return addMonthsClamped(end, -12);
    default:
      return new Date(end);
  }
}

export function resolvePeriod(
  period: Period,
  now: Date = new Date(),
  range: { startStr?: string; endStr?: string } = {},
): { startDate: Date; endDate: Date } {
  const endDate = range.endStr ? parse(range.endStr, 'endDate') : new Date(now);
  const startDate = range.startStr
    ? parse(range.startStr, 'startDate')
    : periodStart(period, endDate);
  if (startDate > endDate) {
    throw new BadRequestException('startDate must be <= endDate');
  }
  return { startDate, endDate };
}
