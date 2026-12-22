import { normalizeMsisdn } from '../integrations/irembo-pay/irembo-pay.types';

export type MomoNetwork = 'MTN' | 'AIRTEL';

/**
 * Which mobile-money network a Rwandan number is on, read from its prefix:
 * 078 and 079 are MTN, 072 and 073 are Airtel.
 *
 * A prompt has to be sent through the payer's own network — the gateway rejects
 * an Airtel number pushed as MTN (`PAYMENT_PROVIDER_ERROR`) — so a caller that
 * always says "MTN" can never reach an Airtel subscriber.
 *
 * Undefined for anything that is not a Rwandan mobile number.
 */
export function momoNetworkFor(phone?: string | null): MomoNetwork | undefined {
  const local = normalizeMsisdn(phone ?? '');
  if (/^07[89]\d{7}$/.test(local)) return 'MTN';
  if (/^07[23]\d{7}$/.test(local)) return 'AIRTEL';
  return undefined;
}
