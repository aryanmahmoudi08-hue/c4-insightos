import { describe, expect, it } from "vitest";
import { paymentMethodLabel, readWhopPayment, whopMoneyCents } from "./whop-payment";

describe("reading a Whop payment", () => {
  it("reads the current Payment object", () => {
    const p = readWhopPayment({
      id: "pay_1",
      customer_email: "Lead@Example.com",
      total: { amount: "4500.00", currency: "usd", decimals: 2 },
      amount_after_fees: { amount: "4320.00", currency: "usd" },
      product_id: "prod_1",
      variant_id: "plan_1",
      line_items: [{ product_id: "prod_1", product_title: "Ascend Mentorship" }],
      billing_reason: "one_time",
      payment_method_type: "klarna",
    });
    expect(p).toMatchObject({
      email: "lead@example.com",
      grossCents: 450000,
      currency: "USD",
      productId: "prod_1",
      productName: "Ascend Mentorship",
      planId: "plan_1",
      paymentType: "pif",
      paymentMethod: "klarna",
    });
  });

  it("still reads the older shape (user.email, settlement_amount as a decimal)", () => {
    const p = readWhopPayment({
      user: { email: "old@example.com" },
      settlement_amount: 6.9,
      currency: "cad",
    });
    expect(p).toMatchObject({ email: "old@example.com", grossCents: 690, currency: "CAD" });
    expect(p.productName).toBeNull();
    expect(p.paymentType).toBeNull();
  });

  it("calls a plan's first and later charges installments, and leaves the rest unset", () => {
    expect(readWhopPayment({ billing_reason: "subscription_create" }).paymentType).toBe(
      "installment",
    );
    expect(readWhopPayment({ billing_reason: "subscription_cycle" }).paymentType).toBe(
      "installment",
    );
    expect(readWhopPayment({ billing_reason: "manual" }).paymentType).toBeNull();
  });

  it("reads money as a Money object, a decimal string or a number", () => {
    expect(whopMoneyCents({ amount: "12.345" })).toBe(1235);
    expect(whopMoneyCents("99.99")).toBe(9999);
    expect(whopMoneyCents(5)).toBe(500);
    expect(whopMoneyCents(null)).toBeNull();
    expect(whopMoneyCents("abc")).toBeNull();
  });

  it("labels payment methods", () => {
    expect(paymentMethodLabel("affirm")).toBe("Affirm");
    expect(paymentMethodLabel("us_bank_account")).toBe("Bank account");
    expect(paymentMethodLabel("some_new_rail")).toBe("some new rail");
    expect(paymentMethodLabel(null)).toBeNull();
  });
});
