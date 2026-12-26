import { describe, expect, it } from 'vitest';
import { calculateLossEstimatedValue } from './lossValue';

const milk = { default_unit_price: 2000 };

describe('calculateLossEstimatedValue', () => {
  it('multiplies quantity by unit price', () => {
    expect(calculateLossEstimatedValue('6', milk)).toBe('12000');
  });
  it('handles decimal quantities', () => {
    expect(calculateLossEstimatedValue('2.5', milk)).toBe('5000');
  });
  it('rounds to 2 decimals', () => {
    expect(calculateLossEstimatedValue('1.333', { default_unit_price: 1 })).toBe('1.33');
  });
  it('returns null without a product (manual fallback)', () => {
    expect(calculateLossEstimatedValue('6', null)).toBeNull();
    expect(calculateLossEstimatedValue('6', undefined)).toBeNull();
  });
  it('returns null for empty, zero, negative or invalid quantity', () => {
    for (const q of ['', '  ', '0', '-3', 'abc']) {
      expect(calculateLossEstimatedValue(q, milk)).toBeNull();
    }
  });
});
