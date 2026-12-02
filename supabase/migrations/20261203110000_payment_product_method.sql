-- What a processor payment was for, and how the buyer paid.
--
-- Whop sends the product, the plan, where the charge sits in that plan, and
-- the payment method (card, Klarna, Affirm, ...) with every payment. They
-- are stored as sent; payment_type (pif / installment) is derived from the
-- billing reason in src/lib/whop-payment.ts.

alter table public.payments
  add column if not exists product_name text,
  add column if not exists product_external_id text,
  add column if not exists plan_external_id text,
  add column if not exists payment_method text,
  add column if not exists billing_reason text;
