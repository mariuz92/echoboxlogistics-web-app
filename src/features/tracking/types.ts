import type { OrderStatus } from "../../types/domain";

/** What the guide may see of their order (the `get_order_tracking` function). */
export interface OrderTracking {
  company: string;
  slug: string;
  timezone: string;
  status: OrderStatus;
  guide_name: string;
  radios_count: number;
  radio_channel: number | null;
  delivery_at: string;
  delivery_address: string;
  delivered_at: string | null;
  pickup_at: string | null;
  pickup_address: string | null;
  picked_up_at: string | null;
  /** The rider of the current leg, when one is assigned and the company shows them. */
  rider: TrackingRider | null;
  /** Where the rider is, only while they are on the way and sharing (never older than 10 minutes). */
  location: TrackingLocation | null;
  /** The status changes the order went through, oldest first. */
  events: { status: OrderStatus; at: string }[];
}

export interface TrackingRider {
  /** First name only. */
  name: string | null;
  phone: string | null;
  leg: "delivery" | "pickup";
}

export interface TrackingLocation {
  lat: number;
  lng: number;
  accuracy_m: number | null;
  at: string;
}
