/**
 * Which payments count as money, and which were tests.
 *
 * The public site took payments through IremboPay's sandbox merchant before it
 * took them through the production one, and the rows those test payments left
 * behind — donations, paid marriage applications — look exactly like real ones:
 * neither table says which merchant was charged. The invoice does
 * (`irembopay_invoices.environment`), so the answer is read from there.
 *
 * Money reports use these conditions so that a sandbox payment is never added
 * to what RMC received. Nothing is deleted: the rows stay where they are, and
 * the gateway's own records stay under Settings → Payments.
 *
 * On a database that has never seen a production invoice (a developer's, or a
 * staging one on the sandbox) there is nothing to tell apart, and every row
 * counts — otherwise those reports would always be empty.
 *
 * Both functions return a parenthesised SQL condition for a query builder's
 * `andWhere`. Columns are written by their real, quoted names on purpose:
 * TypeORM rewrites `alias.property` only where it recognises one, and leaves
 * these alone.
 */

const INVOICES = '"irembopay_invoices"';

/** True on a database where the production merchant has never been charged. */
const NEVER_WENT_LIVE = `NOT EXISTS (SELECT 1 FROM ${INVOICES} "rp_live" WHERE "rp_live"."environment" = 'production')`;

/** When the production merchant was first charged. */
const WENT_LIVE_AT = `(SELECT MIN("rp_first"."created_at") FROM ${INVOICES} "rp_first" WHERE "rp_first"."environment" = 'production')`;

/**
 * A donation that is not a test.
 *
 * - Its invoice was raised on the production merchant, or
 * - it has no invoice at all and was made after the site went live — a donor
 *   whose attempt failed before the gateway answered. Without an invoice before
 *   that day it is from an older test gateway, or was booked without a charge.
 *
 * A basket shares one invoice; every donation in it carries the invoice's
 * transaction id in `payment_reference` (historically with a `|suffix`).
 *
 * @param alias the donations alias of the query, e.g. `donation`
 */
export function realDonationSql(alias: string): string {
  const reference = `split_part("${alias}"."payment_reference", '|', 1)`;
  const invoice = (extra = ''): string =>
    `SELECT 1 FROM ${INVOICES} "rp_inv" WHERE "rp_inv"."transaction_id" = ${reference}${extra}`;

  return `(
    ${NEVER_WENT_LIVE}
    OR EXISTS (${invoice(` AND "rp_inv"."environment" = 'production'`)})
    OR (NOT EXISTS (${invoice()}) AND "${alias}"."donated_at" >= ${WENT_LIVE_AT})
  )`;
}

/**
 * A marriage application whose payment is not a test.
 *
 * Unlike a donation, a marriage fee can be paid at the office, and an
 * application can be unpaid. So this hides only what was provably a test: an
 * application whose every payment attempt went through a gateway, none of them
 * the production merchant. It stays when
 *
 * - an invoice was raised for it on the production merchant, or
 * - an administrator confirmed its payment by hand (a transaction with no
 *   gateway reference), or
 * - no gateway was ever asked — unpaid, or waiting for cash.
 *
 * @param alias the marriage_applications alias of the query, e.g. `app`
 */
export function realMarriagePaymentSql(alias: string): string {
  const transaction = (condition: string): string =>
    `SELECT 1 FROM "marriage_transactions" "rp_tx" WHERE "rp_tx"."application_id" = "${alias}"."id" AND ${condition}`;

  return `(
    ${NEVER_WENT_LIVE}
    OR EXISTS (SELECT 1 FROM ${INVOICES} "rp_inv" WHERE "rp_inv"."reference_id" = "${alias}"."id" AND "rp_inv"."environment" = 'production')
    OR EXISTS (${transaction(`"rp_tx"."provider_ref" IS NULL AND "rp_tx"."status" = 'completed'`)})
    OR NOT EXISTS (${transaction(`"rp_tx"."provider_ref" IS NOT NULL`)})
  )`;
}
