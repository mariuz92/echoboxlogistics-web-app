import { beforeEach, describe, expect, it, vi } from "vitest";
import { internationalDigits, mapsLink, osmEmbedUrl, telLink, whatsappLink } from "./contact";
import { forgetOrder, rememberOrder, savedOrders } from "./savedOrders";
import { trackingSteps } from "./steps";
import { MIN_GAP_MS, shouldReport } from "./useLocationSharing";
import type { OrderTracking } from "./types";

describe("phone links", () => {
  it("understands the shapes people type", () => {
    expect(internationalDigits("+39 333 111 2222")).toBe("393331112222");
    expect(internationalDigits("333 111 2222")).toBe("393331112222"); // a national number: Italy by default
    expect(internationalDigits("0039 333 1112222")).toBe("393331112222");
    expect(internationalDigits("06 1234 5678")).toBe("390612345678"); // landlines keep their 0
    expect(internationalDigits("+1 (555) 010-9999")).toBe("15550109999");
    expect(internationalDigits("333 111 2222", "44")).toBe("443331112222");
  });
  it("refuses what is not a number", () => {
    expect(internationalDigits("")).toBeNull();
    expect(internationalDigits(null)).toBeNull();
    expect(internationalDigits("abc")).toBeNull();
    expect(internationalDigits("123")).toBeNull();
    expect(internationalDigits("+1234567890123456789")).toBeNull();
  });
  it("builds tel and WhatsApp links", () => {
    expect(telLink("+39 333 111 2222")).toBe("tel:+393331112222");
    expect(telLink("nope")).toBeNull();
    expect(whatsappLink("+39 333 111 2222", "Ciao Anna, sono la guida & ho una domanda")).toBe(
      "https://wa.me/393331112222?text=Ciao%20Anna%2C%20sono%20la%20guida%20%26%20ho%20una%20domanda",
    );
    expect(whatsappLink("", "x")).toBeNull();
  });
  it("builds map links", () => {
    expect(mapsLink(41.9028, 12.4964)).toBe("https://www.google.com/maps?q=41.90280,12.49640");
    const url = osmEmbedUrl(41.9028, 12.4964);
    expect(url).toContain("openstreetmap.org/export/embed.html");
    expect(url).toContain("marker=41.90280,12.49640");
    expect(url).toContain("bbox=12.48840,41.89780,12.50440,41.90780");
  });
});

const base: Pick<OrderTracking, "status" | "events" | "delivery_at" | "pickup_at"> = {
  status: "received",
  events: [{ status: "received", at: "2026-12-01T08:00:00Z" }],
  delivery_at: "2026-12-02T09:00:00Z",
  pickup_at: "2026-12-02T17:00:00Z",
};
const states = (o: typeof base) => trackingSteps(o).map((s) => `${s.key}:${s.state}`);

describe("tracking steps", () => {
  it("a new order is received and waits for a rider", () => {
    expect(states(base)).toEqual(["received:current", "assigned:pending", "on_the_way:pending", "delivered:pending", "pickup:pending", "picked_up:pending"]);
  });
  it("a rider is assigned", () => {
    expect(states({ ...base, status: "delivery_assigned" })).toEqual(["received:done", "assigned:current", "on_the_way:pending", "delivered:pending", "pickup:pending", "picked_up:pending"]);
  });
  it("out for delivery", () => {
    expect(states({ ...base, status: "out_for_delivery" }).slice(0, 4)).toEqual(["received:done", "assigned:done", "on_the_way:current", "delivered:pending"]);
  });
  it("delivered: the delivery is done and the pickup waits", () => {
    expect(states({ ...base, status: "delivered" })).toEqual(["received:done", "assigned:done", "on_the_way:done", "delivered:done", "pickup:pending", "picked_up:pending"]);
  });
  it("the pickup is on the way", () => {
    expect(states({ ...base, status: "out_for_pickup" })).toEqual(["received:done", "assigned:done", "on_the_way:done", "delivered:done", "pickup:current", "picked_up:pending"]);
  });
  it("everything is done once the radios are back", () => {
    expect(states({ ...base, status: "picked_up" }).every((s) => s.endsWith(":done"))).toBe(true);
  });
  it("an order without a pickup stops at the delivery", () => {
    expect(states({ ...base, pickup_at: null, status: "delivered" })).toEqual(["received:done", "assigned:done", "on_the_way:done", "delivered:done"]);
  });
  it("but shows the pickup once one is arranged", () => {
    expect(states({ ...base, pickup_at: null, status: "awaiting_pickup" })).toHaveLength(6);
  });
  it("a cancelled order has no steps", () => {
    expect(trackingSteps({ ...base, status: "cancelled" })).toEqual([]);
  });
  it("takes the time of a step from the order's history and the planned time for what is ahead", () => {
    const steps = trackingSteps({
      ...base,
      status: "out_for_delivery",
      events: [
        { status: "received", at: "2026-12-01T08:00:00Z" },
        { status: "delivery_assigned", at: "2026-12-01T09:00:00Z" },
        { status: "out_for_delivery", at: "2026-12-02T08:30:00Z" },
      ],
    });
    expect(steps[1].at).toBe("2026-12-01T09:00:00Z");
    expect(steps[2].at).toBe("2026-12-02T08:30:00Z");
    expect(steps[2].plannedAt).toBe(base.delivery_at);
    expect(steps[4].plannedAt).toBe(base.pickup_at);
    expect(steps[0].plannedAt).toBeNull(); // done steps show what happened
  });
});

describe("orders remembered on the device", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  it("remembers newest first, per company", () => {
    rememberOrder("acme", "a".repeat(32), 1);
    rememberOrder("acme", "b".repeat(32), 2);
    rememberOrder("other", "c".repeat(32), 3);
    expect(savedOrders("acme")).toEqual(["b".repeat(32), "a".repeat(32)]);
    expect(savedOrders("other")).toEqual(["c".repeat(32)]);
    expect(savedOrders("nobody")).toEqual([]);
  });
  it("does not repeat an order and keeps a few", () => {
    for (let i = 0; i < 12; i++) rememberOrder("acme", String(i).padStart(32, "0"), i);
    rememberOrder("acme", "0".repeat(31) + "5", 100);
    const list = savedOrders("acme");
    expect(list).toHaveLength(8);
    expect(list[0]).toBe("0".repeat(31) + "5");
    expect(new Set(list).size).toBe(8);
  });
  it("forgets", () => {
    rememberOrder("acme", "a".repeat(32), 1);
    forgetOrder("a".repeat(32));
    expect(savedOrders("acme")).toEqual([]);
  });
  it("survives a broken store", () => {
    store.set("echobox-guide-orders", "{not json");
    expect(savedOrders("acme")).toEqual([]);
    rememberOrder("acme", "a".repeat(32), 1);
    expect(savedOrders("acme")).toEqual(["a".repeat(32)]);
  });
});

describe("location reports", () => {
  it("sends the first position at once, then at most every 20 seconds", () => {
    expect(shouldReport(null, 1000)).toBe(true);
    expect(shouldReport(1000, 1000 + MIN_GAP_MS - 1)).toBe(false);
    expect(shouldReport(1000, 1000 + MIN_GAP_MS)).toBe(true);
  });
});
