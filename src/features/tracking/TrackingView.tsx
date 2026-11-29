import { Link } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Descriptions, Flex, Result, Skeleton, Space, Tag, Typography } from "antd";
import { CheckCircleFilled, EnvironmentOutlined, PhoneOutlined, WhatsAppOutlined } from "@ant-design/icons";
import { fmtDateTime, fmtRelative } from "../../lib/dates";
import { getOrderTracking } from "./api";
import { mapsLink, osmEmbedUrl, telLink, whatsappLink } from "./contact";
import { trackingSteps, type StepKey, type TrackingStep } from "./steps";
import type { OrderTracking } from "./types";
import { t } from "../../i18n";

const STEP_LABELS: Record<StepKey, () => string> = {
  received: () => t("Richiesta ricevuta"),
  assigned: () => t("Rider assegnato"),
  on_the_way: () => t("Radio in consegna"),
  delivered: () => t("Radio consegnate"),
  pickup: () => t("Ritiro delle radio"),
  picked_up: () => t("Radio ritirate"),
};

const CLOSED = new Set(["picked_up", "cancelled"]);

function StepRow({ step, tz, last }: { step: TrackingStep; tz: string; last: boolean }) {
  const done = step.state === "done";
  const current = step.state === "current";
  const when = step.at ? fmtDateTime(step.at, tz) : step.plannedAt ? t("Previsto: {when}", { when: fmtDateTime(step.plannedAt, tz) }) : null;
  return (
    <li style={{ display: "flex", gap: 14, paddingBottom: last ? 0 : 18, position: "relative" }} aria-current={current ? "step" : undefined}>
      {!last && (
        <span
          aria-hidden
          style={{ position: "absolute", left: 11, top: 26, bottom: 0, width: 2, background: done ? "var(--ant-color-success)" : "var(--ant-color-border)" }}
        />
      )}
      <span
        aria-hidden
        style={{
          flex: "none",
          width: 24,
          height: 24,
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          background: done ? "transparent" : current ? "var(--ant-color-primary)" : "var(--ant-color-bg-container)",
          border: done ? "none" : `2px solid ${current ? "var(--ant-color-primary)" : "var(--ant-color-border)"}`,
          boxShadow: current ? "0 0 0 4px var(--ant-color-primary-bg)" : undefined,
        }}
      >
        {done ? <CheckCircleFilled style={{ fontSize: 24, color: "var(--ant-color-success)" }} /> : current ? <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#fff" }} /> : null}
      </span>
      <div>
        <Typography.Text strong={current || done} type={step.state === "pending" ? "secondary" : undefined}>
          {STEP_LABELS[step.key]()}
        </Typography.Text>
        {when && (
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              {when}
            </Typography.Text>
          </div>
        )}
      </div>
    </li>
  );
}

function RiderCard({ order }: { order: OrderTracking }) {
  const rider = order.rider!;
  const name = rider.name || t("Il tuo rider");
  const onTheWay = order.status === "out_for_delivery" || order.status === "out_for_pickup";
  const message = rider.name
    ? t("Ciao {name}, sono {guide} ({company}). Ti scrivo per le radioguide.", { name: rider.name, guide: order.guide_name, company: order.company })
    : t("Ciao, sono {guide} ({company}). Ti scrivo per le radioguide.", { guide: order.guide_name, company: order.company });
  const call = telLink(rider.phone);
  const chat = whatsappLink(rider.phone, message);
  return (
    <Card size="small" title={t("Il tuo rider")}>
      <Flex vertical gap={10}>
        <div>
          <Typography.Text strong style={{ fontSize: 18 }}>
            {name}
          </Typography.Text>
          <div>
            <Typography.Text type="secondary">
              {rider.leg === "delivery"
                ? onTheWay ? t("Sta arrivando con le radio") : t("Ti consegnerà le radio")
                : onTheWay ? t("Sta arrivando a ritirare le radio") : t("Passerà a ritirare le radio")}
            </Typography.Text>
          </div>
        </div>
        {call || chat ? (
          <Space wrap>
            {call && (
              <Button type="primary" icon={<PhoneOutlined />} href={call}>
                {t("Chiama")}
              </Button>
            )}
            {chat && (
              <Button icon={<WhatsAppOutlined />} href={chat} target="_blank" rel="noopener noreferrer">
                {t("Scrivi su WhatsApp")}
              </Button>
            )}
          </Space>
        ) : (
          <Typography.Text type="secondary">{t("Il numero del rider non è disponibile.")}</Typography.Text>
        )}
      </Flex>
    </Card>
  );
}

function LocationCard({ order }: { order: OrderTracking }) {
  const loc = order.location;
  if (!loc) {
    return (
      <Card size="small" title={t("Dove si trova")}>
        <Typography.Text type="secondary">{t("La posizione del rider non è disponibile al momento.")}</Typography.Text>
      </Card>
    );
  }
  return (
    <Card size="small" title={t("Dove si trova")} styles={{ body: { padding: 0 } }}>
      <iframe
        title={t("Posizione del rider sulla mappa")}
        src={osmEmbedUrl(loc.lat, loc.lng)}
        loading="lazy"
        referrerPolicy="no-referrer"
        style={{ border: 0, width: "100%", height: 260, display: "block" }}
      />
      <Flex justify="space-between" align="center" wrap gap={8} style={{ padding: "10px 16px" }}>
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          {t("Posizione aggiornata {when}", { when: fmtRelative(loc.at) })}
        </Typography.Text>
        <Button size="small" icon={<EnvironmentOutlined />} href={mapsLink(loc.lat, loc.lng)} target="_blank" rel="noopener noreferrer">
          {t("Apri nella mappa")}
        </Button>
      </Flex>
    </Card>
  );
}

interface TrackingViewProps {
  token: string;
  /** Shown inside another page (right after booking): no outer title. */
  embedded?: boolean;
}

/**
 * The guide's view of their order: where it stands, who the rider is (with call and WhatsApp), and where the rider is
 * while on the way. It refreshes by itself every 15 seconds until the order is closed.
 */
export function TrackingView({ token, embedded = false }: TrackingViewProps) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["tracking", token],
    queryFn: () => getOrderTracking(token),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data && CLOSED.has(query.state.data.status) ? false : 15_000),
    retry: 1,
  });

  if (isLoading) return <Card><Skeleton active paragraph={{ rows: 6 }} /></Card>;
  if (isError && !data) {
    return (
      <Alert
        type="warning"
        showIcon
        title={t("Impossibile caricare l’ordine.")}
        action={<Button size="small" onClick={() => void refetch()}>{t("Riprova")}</Button>}
      />
    );
  }
  if (!data) {
    return (
      <Card>
        <Result status="404" title={t("Link non valido")} subTitle={t("Questo link non è valido o è scaduto. Chiedi il link corretto a chi ti fornisce il servizio.")} />
      </Card>
    );
  }

  const tz = data.timezone;
  const steps = trackingSteps(data);
  const onTheWay = data.status === "out_for_delivery" || data.status === "out_for_pickup";

  return (
    <Flex vertical gap={16}>
      {!embedded && (
        <div>
          <Typography.Title level={3} style={{ margin: 0, color: "#fff" }}>
            {t("Segui il tuo ordine")}
          </Typography.Title>
          <Typography.Text style={{ color: "rgba(255,255,255,0.75)" }}>{data.company}</Typography.Text>
        </div>
      )}

      {data.status === "cancelled" ? (
        <Card>
          <Result
            status="warning"
            title={t("Ordine annullato")}
            subTitle={t("Questo ordine è stato annullato. Contatta {company} per informazioni.", { company: data.company })}
          />
        </Card>
      ) : (
        <Card size="small" title={embedded ? t("Segui il tuo ordine") : t("A che punto siamo")} extra={onTheWay ? <Tag color="processing">{t("In arrivo")}</Tag> : null}>
          <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {steps.map((step, i) => (
              <StepRow key={step.key} step={step} tz={tz} last={i === steps.length - 1} />
            ))}
          </ol>
        </Card>
      )}

      {data.rider && <RiderCard order={data} />}
      {data.rider && onTheWay && <LocationCard order={data} />}

      <Card size="small" title={t("Dettagli")}>
        <Descriptions
          size="small"
          column={1}
          items={[
            { key: "radios", label: t("Radioguide"), children: data.radios_count },
            ...(data.radio_channel != null ? [{ key: "channel", label: t("Canale"), children: data.radio_channel }] : []),
            {
              key: "delivery",
              label: t("Consegna"),
              children: (
                <>
                  {fmtDateTime(data.delivery_at, tz)}
                  <br />
                  {data.delivery_address}
                </>
              ),
            },
            ...(data.pickup_at || data.pickup_address
              ? [
                  {
                    key: "pickup",
                    label: t("Ritiro"),
                    children: (
                      <>
                        {data.pickup_at ? fmtDateTime(data.pickup_at, tz) : null}
                        {data.pickup_address ? (
                          <>
                            <br />
                            {data.pickup_address}
                          </>
                        ) : null}
                      </>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>
      {!embedded && (
        <Typography.Text style={{ textAlign: "center" }}>
          <Link to={`/book/${data.slug}`}>{t("Prenota un altro servizio")}</Link>
        </Typography.Text>
      )}
      {!data.rider && (data.status === "received" || data.status === "awaiting_pickup" || (data.status === "delivered" && data.pickup_at)) && (
        <Typography.Text type="secondary" style={{ textAlign: "center" }}>
          {data.status === "received"
            ? t("Quando un rider sarà assegnato lo vedrai qui, con il suo numero per chiamarlo o scrivergli.")
            : t("Per il ritiro vedrai qui il rider appena sarà assegnato, con il suo numero per chiamarlo o scrivergli.")}
        </Typography.Text>
      )}
    </Flex>
  );
}
