import { describe, expect, it } from 'vitest';
import { describeWmoCode, getFarmWeatherAdvisory } from './weather';

const calm = { rainProbability: 10, windSpeed: 8 };
const mild = { tempMax: 29, rainProbMax: 10, rainSumMm: 0, windMax: 12 };

describe('describeWmoCode', () => {
  it('maps common codes', () => {
    expect(describeWmoCode(0)).toEqual({ label: 'Clear sky', icon: 'sun' });
    expect(describeWmoCode(2).icon).toBe('partly-cloudy');
    expect(describeWmoCode(3).icon).toBe('cloud');
    expect(describeWmoCode(45).icon).toBe('fog');
    expect(describeWmoCode(53).icon).toBe('drizzle');
    expect(describeWmoCode(63).icon).toBe('rain');
    expect(describeWmoCode(81).icon).toBe('rain');
    expect(describeWmoCode(95).icon).toBe('storm');
  });

  it('falls back for unknown codes', () => {
    expect(describeWmoCode(123)).toEqual({ label: 'Unknown', icon: 'cloud' });
  });
});

describe('getFarmWeatherAdvisory', () => {
  it('warns on high rain probability', () => {
    const r = getFarmWeatherAdvisory({ ...calm, rainProbability: 65 }, mild);
    expect(r.severity).toBe('caution');
    expect(r.message).toContain('Rain expected');
  });

  it('warns on rain amount', () => {
    expect(getFarmWeatherAdvisory(calm, { ...mild, rainSumMm: 5 }).message).toContain('Rain expected');
  });

  it('warns on wind', () => {
    const r = getFarmWeatherAdvisory({ ...calm, windSpeed: 22 }, mild);
    expect(r.severity).toBe('caution');
    expect(r.message).toContain('Windy');
  });

  it('warns on heat', () => {
    const r = getFarmWeatherAdvisory(calm, { ...mild, tempMax: 34 });
    expect(r.severity).toBe('warning');
    expect(r.message).toContain('High heat');
  });

  it('is good otherwise', () => {
    const r = getFarmWeatherAdvisory(calm, mild);
    expect(r.severity).toBe('good');
    expect(r.message).toContain('Good field conditions');
  });
});
