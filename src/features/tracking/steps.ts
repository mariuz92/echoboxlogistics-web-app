import type { OrderStatus } from "../../types/domain";
import type { OrderTracking } from "./types";

export type StepKey = "received" | "assigned" | "on_the_way" | "delivered" | "pickup" | "picked_up";
export type StepState = "done" | "current" | "pending";

export interface TrackingStep {
  key: StepKey;
  state: StepState;
  /** When it happened (from the order's history). */
  at: string | null;
  /** When it is planned, for steps that have not happened yet. */
  plannedAt: string | null;
}

/** The furthest step each status has reached. */
const REACHED: Record<Exclude<OrderStatus, "cancelled">, number> = {
  received: 0,
  delivery_assigned: 1,
  out_for_delivery: 2,
  delivered: 3,
  awaiting_pickup: 3,
  pickup_assigned: 4,
  out_for_pickup: 4,
  picked_up: 5,
};

/** Statuses in which that step is still in progress (the others have finished it). */
const IN_PROGRESS = new Set<OrderStatus>(["received", "delivery_assigned", "out_for_delivery", "pickup_assigned", "out_for_pickup"]);

const STEP_STATUSES: Record<StepKey, OrderStatus[]> = {
  received: ["received"],
  assigned: ["delivery_assigned"],
  on_the_way: ["out_for_delivery"],
  delivered: ["delivered"],
  pickup: ["out_for_pickup", "pickup_assigned", "awaiting_pickup"],
  picked_up: ["picked_up"],
};

const ALL: StepKey[] = ["received", "assigned", "on_the_way", "delivered", "pickup", "picked_up"];

/** The steps of the order as the guide sees them, in order. A cancelled order has none. */
export function trackingSteps(
  order: Pick<OrderTracking, "status" | "events" | "delivery_at" | "pickup_at">,
): TrackingStep[] {
  if (order.status === "cancelled") return [];
  const reached = REACHED[order.status];
  const showPickup = Boolean(order.pickup_at) || reached >= 3 && order.status !== "delivered";
  const keys = showPickup ? ALL : ALL.slice(0, 4);

  return keys.map((key, index) => {
    const wanted = STEP_STATUSES[key];
    // the first time the order reached one of the statuses of this step
    const at = order.events.find((e) => wanted.includes(e.status))?.at ?? null;
    const state: StepState =
      index < reached ? "done" : index === reached ? (IN_PROGRESS.has(order.status) ? "current" : "done") : "pending";
    const plannedAt =
      state === "done" ? null
      : key === "on_the_way" || key === "delivered" || key === "assigned" ? order.delivery_at
      : key === "pickup" || key === "picked_up" ? order.pickup_at
      : null;
    return { key, state, at, plannedAt };
  });
}
