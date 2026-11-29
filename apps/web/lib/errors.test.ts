import { describe, expect, it } from 'vitest';
import { messageForStatus, NETWORK_ERROR_MESSAGE } from './errors';

describe('messageForStatus', () => {
  it.each([
    [429, /too many/i],
    [403, /verif/i],
    [400, /check/i],
    [415, /photo/i],
    [413, /too large/i],
    [500, /something went wrong/i],
  ])('maps %i to a human message', (status, re) => {
    expect(messageForStatus(status)).toMatch(re);
  });
  it('has a network error message that says data is kept', () => {
    expect(NETWORK_ERROR_MESSAGE).toMatch(/kept/i);
  });
});
