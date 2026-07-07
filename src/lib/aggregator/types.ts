export interface OrderEmailLineItem {
  description: string;
  amount: number;
}

export interface OrderEmail {
  messageId: string;
  vendor: string;
  date: Date;
  lineItems: OrderEmailLineItem[];
}

export interface AggregatorCardLine {
  sourceRef: string;
  vendor: string;
  date: Date;
  amount: number;
}

export interface AggregatorMatch {
  cardSourceRef: string;
  orderMessageId: string;
  lineItems: OrderEmailLineItem[];
}

/** Vendors whose card lines never identify the item on their own (section 6.4). */
export const AGGREGATOR_VENDORS = ["amazon", "ebay"] as const;
