import { momoNetworkFor } from './momo-network';

describe('momoNetworkFor', () => {
  it.each([
    ['0781234567', 'MTN'],
    ['0791234567', 'MTN'],
    ['+250781234567', 'MTN'],
    ['250 78 123 4567', 'MTN'],
    ['781234567', 'MTN'],
    ['0721234567', 'AIRTEL'],
    ['0731234567', 'AIRTEL'],
    ['+250731234567', 'AIRTEL'],
  ])('reads %s as %s', (phone, network) => {
    expect(momoNetworkFor(phone)).toBe(network);
  });

  // Not a number a prompt can be sent to. Guessing a network here would only
  // turn "no prompt" into a rejected one.
  it.each(['', '12345', '0751234567', '078123456', '07812345678', '+14155550123', null, undefined])(
    'has no network for %j',
    (phone) => {
      expect(momoNetworkFor(phone)).toBeUndefined();
    },
  );
});
