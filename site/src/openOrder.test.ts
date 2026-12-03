import { describe, expect, it } from "vitest";
import { openOrder } from "./openOrder";

describe("the order open in the playground's viewer", () => {
  it("is the id on an order's page", () => {
    expect(openOrder("#/r/orders/j5745ydh5g8v0p4ec2gszbrb1x8kd3m8")).toBe("j5745ydh5g8v0p4ec2gszbrb1x8kd3m8");
    expect(openOrder("#r/orders/abc")).toBe("abc");
    expect(openOrder("#/r/orders/abc?x=1")).toBe("abc");
    expect(openOrder("#/r/orders/a%2Fb")).toBe("a/b");
  });

  it("is none on the viewer's other pages, another table's row, or a garbled hash", () => {
    expect(openOrder("")).toBeNull();
    expect(openOrder("#/")).toBeNull();
    expect(openOrder("#/t/orders?s=order.waiting")).toBeNull();
    expect(openOrder("#/r/orders")).toBeNull();
    expect(openOrder("#/r/orders/")).toBeNull();
    expect(openOrder("#/r/customers/abc")).toBeNull();
    expect(openOrder("#/r/orders/%E0%A4%A")).toBeNull();
  });
});
