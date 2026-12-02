/**
 * Reading a Whop payment (the `data` of a payment.* webhook).
 *
 * Field names follow Whop's current Payment object (docs.whop.com,
 * api-reference/payments): `customer_email`, money as Money objects
 * ({ amount: "1234.50", currency }) or plain decimals, `line_items[]` for the
 * product, `billing_reason` for where the payment sits in a plan, and
 * `payment_method_type` (card, klarna, affirm, ...). Older field names this
 * handler used to read (`user.email`, `settlement_amount`) are still accepted,
 * so a payload in either shape is read the same.
 */

import type { PaymentTypeKey } from "./payments-ledger";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A Money object or a bare decimal, in major units → cents. */
export function whopMoneyCents(v: unknown): number | null {
  const o = obj(v);
  const raw = o ? o.amount : v;
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Payment methods that pay the business in full and collect from the buyer
 *  over time (buy now, pay later). */
export const FINANCING_METHODS = new Set(["klarna", "affirm", "afterpay_clearpay", "sezzle"]);

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  card: "Card",
  klarna: "Klarna",
  affirm: "Affirm",
  afterpay_clearpay: "Afterpay",
  sezzle: "Sezzle",
  crypto: "Crypto",
  paypal: "PayPal",
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  link: "Link",
  us_bank_account: "Bank account",
};

export function paymentMethodLabel(method: string | null | undefined): string | null {
  if (!method) return null;
  return PAYMENT_METHOD_LABELS[method] ?? method.replace(/_/g, " ");
}

/**
 * Where the payment sits in a plan. A one-time charge is paid in full (even
 * through Klarna/Affirm: the business is paid in full, the buyer pays the
 * lender); the first and later charges of a Whop plan are installments.
 * Anything else (a manual charge, an add-on, a plan change) is left unset
 * rather than guessed.
 */
export function whopPaymentType(billingReason: string | null): PaymentTypeKey | null {
  switch (billingReason) {
    case "one_time":
      return "pif";
    case "subscription_create":
    case "subscription_cycle":
      return "installment";
    default:
      return null;
  }
}

export type WhopPayment = {
  email: string | null;
  /** What the business collected, before Whop's fees, in the payment's
   *  currency, in cents. */
  grossCents: number;
  currency: string;
  productId: string | null;
  productName: string | null;
  planId: string | null;
  billingReason: string | null;
  paymentType: PaymentTypeKey | null;
  paymentMethod: string | null;
  /** Installments the buyer's financing splits it into, when Whop says. */
  installmentsCount: number | null;
};

export function readWhopPayment(data: unknown): WhopPayment {
  const d = obj(data) ?? {};
  const user = obj(d.user);
  const lineItem = Array.isArray(d.line_items) ? obj(d.line_items[0]) : null;
  const product = obj(d.product);
  const plan = obj(d.plan);
  const instrument = obj(d.payment_instrument);

  const grossCents =
    whopMoneyCents(d.total) ??
    whopMoneyCents(d.settlement_amount) ??
    whopMoneyCents(d.amount_charged) ??
    whopMoneyCents(d.amount_after_fees) ??
    0;
  const currency = (
    str(obj(d.total)?.currency) ??
    str(d.currency) ??
    str(d.settlement_currency) ??
    "usd"
  ).toUpperCase();

  const billingReason = str(d.billing_reason);
  const method = str(d.payment_method_type) ?? str(instrument?.payment_method_type);
  const installments =
    typeof d.financing_installments_count === "number"
      ? d.financing_installments_count
      : typeof instrument?.installment_count === "number"
        ? (instrument.installment_count as number)
        : null;

  return {
    email: (str(d.customer_email) ?? str(user?.email) ?? str(d.email))?.toLowerCase() ?? null,
    grossCents,
    currency,
    productId: str(d.product_id) ?? str(lineItem?.product_id) ?? str(product?.id),
    productName:
      str(lineItem?.product_title) ??
      str(product?.title) ??
      str(product?.name) ??
      str(d.product_title),
    planId: str(d.variant_id) ?? str(d.plan_id) ?? str(plan?.id),
    billingReason,
    paymentType: whopPaymentType(billingReason),
    paymentMethod: method ? method.toLowerCase() : null,
    installmentsCount: installments,
  };
}
