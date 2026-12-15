import { describe, expect, it } from 'vitest';
import { bumpDay, kyivDate, parsePrice, summarize } from './stats';

describe('numeric inputs', () => {
  it('accepts Ukrainian formats without binary rounding', () => {
    expect(parsePrice('12 345,01')).toBe(1234501);
    expect(parsePrice('1\u202f234.5')).toBe(123450);
    expect(parsePrice('0,09')).toBe(9);
  });
  it('rejects zero, scientific notation, excess precision and unsafe quantities', () => {
    for (const value of ['0','-10', '3e4', '10,123', '9999999999999']) expect(parsePrice(value)).toBeNull();
  });
});
describe('Kyiv day and streaks', () => {
  it('rolls at Kyiv midnight in both summer and winter', () => {
    expect(kyivDate(new Date('2026-08-01T21:00:00Z'))).toBe('2026-08-02');
    expect(kyivDate(new Date('2026-01-01T22:00:00Z'))).toBe('2026-01-02');
    expect(bumpDay('2027-01-01',-1)).toBe('2026-12-31');
  });
  it('keeps yesterday’s streak valid until the day is missed', () => {
    const scores=[{date:'2026-12-30',score:375},{date:'2026-12-31',score:500}];
    expect(summarize(scores,'2027-01-01')).toEqual({count:2,best:500,average:438,current:2,longest:2,histogram:[0,0,0,1,1]});
    expect(summarize(scores,'2027-01-02').current).toBe(0);
  });
});
