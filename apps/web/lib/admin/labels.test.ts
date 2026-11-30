import { describe, expect, it } from 'vitest';
import { alertKindLabel, conditionLabels, needLabel } from './labels';

describe('admin labels', () => {
  it('labels every alert kind, including lost_animal_report and no_helper_reached', () => {
    expect(alertKindLabel('lost_animal_report')).toBe('Lost animal reported');
    expect(alertKindLabel('no_helper_reached')).toBe('Helpers matched but none reached');
    expect(alertKindLabel('no_helper_in_range')).toBe('No helper in range');
    expect(alertKindLabel('something_new')).toBe('something_new');
  });

  it('labels the lost kind and falls back to the raw need', () => {
    expect(needLabel('lost')).toBe('Lost animal');
    expect(needLabel('injured')).toBe('Injured');
    expect(needLabel('weird')).toBe('weird');
  });

  it('humanises conditions', () => {
    expect(conditionLabels(['can_move', 'aggressive_or_scared', 'x'])).toEqual(['Can move', 'Aggressive or scared', 'x']);
    expect(conditionLabels(null)).toEqual([]);
  });
});
