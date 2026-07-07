import { AGGREGATOR_VENDORS, type AggregatorCardLine, type AggregatorMatch, type OrderEmail } from "./types";

const AMOUNT_EPSILON = 0.005; // half a penny, guards float rounding
const DEFAULT_WINDOW_DAYS = 3;

function daysBetween(a: Date, b: Date): number {
  return Math.abs(a.getTime() - b.getTime()) / 86_400_000;
}

function orderTotal(email: OrderEmail): number {
  return email.lineItems.reduce((sum, li) => sum + li.amount, 0);
}

export function isAggregatorVendor(vendor: string): boolean {
  return matchedAggregatorKeyword(vendor) !== null;
}

function matchedAggregatorKeyword(vendor: string): (typeof AGGREGATOR_VENDORS)[number] | null {
  const v = vendor.toLowerCase();
  return AGGREGATOR_VENDORS.find((a) => v.includes(a)) ?? null;
}

/**
 * Joins aggregator card lines (Amazon, eBay and similar — section 6.4) to
 * matching order-confirmation emails by amount and a date window, so the
 * Triage drill-in can show what was actually bought instead of an opaque
 * card-statement description. One card line matches at most one order
 * email (the closest by date among exact-amount matches); one order email
 * is consumed by at most one card line.
 */
export function matchAggregatorOrders(
  cardLines: AggregatorCardLine[],
  orderEmails: OrderEmail[],
  windowDays = DEFAULT_WINDOW_DAYS,
): AggregatorMatch[] {
  const matches: AggregatorMatch[] = [];
  const consumedEmailIds = new Set<string>();

  for (const card of cardLines) {
    const keyword = matchedAggregatorKeyword(card.vendor);
    if (!keyword) continue;

    const candidates = orderEmails
      .filter((e) => !consumedEmailIds.has(e.messageId))
      .filter((e) => e.vendor.toLowerCase().includes(keyword))
      .filter((e) => Math.abs(orderTotal(e) - card.amount) <= AMOUNT_EPSILON)
      .filter((e) => daysBetween(e.date, card.date) <= windowDays)
      .sort((a, b) => daysBetween(a.date, card.date) - daysBetween(b.date, card.date));

    const best = candidates[0];
    if (!best) continue;

    consumedEmailIds.add(best.messageId);
    matches.push({
      cardSourceRef: card.sourceRef,
      orderMessageId: best.messageId,
      lineItems: best.lineItems,
    });
  }

  return matches;
}
