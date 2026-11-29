import { useEffect } from "react";
import { Link } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { Card, Flex, Tag, Typography } from "antd";
import { RightOutlined } from "@ant-design/icons";
import { fmtDateTime } from "../../lib/dates";
import { getOrderTracking } from "./api";
import { forgetOrder, savedOrders } from "./savedOrders";
import type { OrderTracking } from "./types";
import { t } from "../../i18n";

const LABEL: Record<OrderTracking["status"], () => string> = {
  received: () => t("Richiesta ricevuta"),
  delivery_assigned: () => t("Rider assegnato"),
  out_for_delivery: () => t("In consegna"),
  delivered: () => t("Radio consegnate"),
  awaiting_pickup: () => t("In attesa di ritiro"),
  pickup_assigned: () => t("Ritiro programmato"),
  out_for_pickup: () => t("In ritiro"),
  picked_up: () => t("Concluso"),
  cancelled: () => t("Annullato"),
};

const COLOR: Partial<Record<OrderTracking["status"], string>> = {
  out_for_delivery: "processing",
  out_for_pickup: "processing",
  picked_up: "success",
  cancelled: "default",
};

/** The orders this device booked (remembered locally), so a guide can come back and follow them. */
export function SavedOrders({ slug }: { slug: string }) {
  const tokens = savedOrders(slug);
  const results = useQueries({
    queries: tokens.map((token) => ({
      queryKey: ["tracking", token],
      queryFn: () => getOrderTracking(token),
      refetchInterval: 30_000,
      retry: 1,
    })),
  });

  // a link that is no longer valid (the order was closed long ago) is forgotten
  const invalid = results.map((r, i) => (r.isSuccess && r.data === null ? tokens[i] : null)).filter(Boolean).join(",");
  useEffect(() => {
    for (const token of invalid.split(",").filter(Boolean)) forgetOrder(token);
  }, [invalid]);

  const rows = results
    .map((r, i) => ({ token: tokens[i], order: r.data }))
    .filter((r): r is { token: string; order: OrderTracking } => Boolean(r.order));
  if (rows.length === 0) return null;

  return (
    <Card size="small" title={t("I tuoi ordini")} style={{ marginBottom: 16 }}>
      <Flex vertical>
        {rows.map(({ token, order }) => (
          <Link
            key={token}
            to={`/track/${token}`}
            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 0", borderTop: "1px solid var(--ant-color-border-secondary)", color: "inherit" }}
          >
            <span>
              <Typography.Text strong>{fmtDateTime(order.delivery_at, order.timezone)}</Typography.Text>
              <br />
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                {order.delivery_address}
              </Typography.Text>
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
              <Tag color={COLOR[order.status]} style={{ margin: 0 }}>
                {LABEL[order.status]()}
              </Tag>
              <RightOutlined aria-hidden />
            </span>
          </Link>
        ))}
      </Flex>
    </Card>
  );
}
