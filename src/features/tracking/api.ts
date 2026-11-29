import { supabase } from "../../lib/supabase";
import type { OrderTracking } from "./types";

/**
 * The progress of an order, for the guide who has its link. Works while signed out. Returns null when the link is
 * not valid (unknown, or the order was closed long ago).
 */
export async function getOrderTracking(token: string): Promise<OrderTracking | null> {
  const { data, error } = await supabase.rpc("get_order_tracking", { p_token: token });
  if (error) throw error;
  return (data ?? null) as unknown as OrderTracking | null;
}

/**
 * The rider's phone says where it is. The server keeps it only while the rider has an order on the way, and
 * returns whether it was stored.
 */
export async function reportRiderLocation(lat: number, lng: number, accuracy?: number): Promise<boolean> {
  const { data, error } = await supabase.rpc("report_rider_location", {
    p_lat: lat,
    p_lng: lng,
    ...(accuracy != null && Number.isFinite(accuracy) ? { p_accuracy: accuracy } : {}),
  });
  if (error) throw error;
  return Boolean(data);
}

/** The guide's link was shared by mistake: make a new one (the old link stops working). */
export async function regenerateTrackingToken(orderId: string): Promise<string> {
  const { data, error } = await supabase.rpc("admin_regenerate_tracking_token", { p_order_id: orderId });
  if (error) throw error;
  return data;
}
