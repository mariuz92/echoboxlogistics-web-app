import { useQueryClient } from "@tanstack/react-query";
import { App, Button, Flex, Input, Popconfirm, Space, Typography } from "antd";
import { CopyOutlined, LinkOutlined, ReloadOutlined, WhatsAppOutlined } from "@ant-design/icons";
import { getErrorMessage } from "../../lib/errors";
import type { Order } from "../../types/domain";
import { queryKeys } from "../orders/hooks";
import { regenerateTrackingToken } from "./api";
import { whatsappLink } from "./contact";
import { useState } from "react";
import { t } from "../../i18n";

/**
 * The private link of the guide's page for this order: copy it, send it on WhatsApp to the guide, or replace it if it
 * was shared by mistake. Whoever has the link sees this order's progress (and the rider, if the company allows it).
 */
export function GuideLink({ order }: { order: Order }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const url = `${window.location.origin}/track/${order.tracking_token}`;
  const chat = whatsappLink(
    order.guide_phone,
    t("Ciao {guide}, da questo link puoi seguire la consegna delle tue radioguide: {url}", { guide: order.guide_name, url }),
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      void message.success(t("Link copiato"));
    } catch {
      void message.info(url);
    }
  };

  const renew = async () => {
    setBusy(true);
    try {
      await regenerateTrackingToken(order.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.orders });
      void message.success(t("Nuovo link creato: quello vecchio non funziona più."));
    } catch (error) {
      void message.error(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Flex vertical gap={10}>
      <Typography.Text type="secondary">
        {t("La guida vede a che punto è l’ordine e, se l’azienda lo consente, il rider con il suo numero e dove si trova. Il link è privato: chi lo ha vede questo ordine.")}
      </Typography.Text>
      <Space.Compact style={{ width: "100%" }}>
        <Input readOnly value={url} prefix={<LinkOutlined />} aria-label={t("Link per la guida")} />
        <Button icon={<CopyOutlined />} onClick={() => void copy()} aria-label={t("Copia link")} />
      </Space.Compact>
      <Space wrap>
        {chat && (
          <Button icon={<WhatsAppOutlined />} href={chat} target="_blank" rel="noopener noreferrer">
            {t("Invia alla guida su WhatsApp")}
          </Button>
        )}
        <Button href={url} target="_blank" rel="noopener noreferrer">
          {t("Apri la pagina della guida")}
        </Button>
        <Popconfirm
          title={t("Creare un nuovo link?")}
          description={t("Il link attuale smette di funzionare: dovrai inviare quello nuovo alla guida.")}
          okText={t("Crea nuovo link")}
          cancelText={t("Annulla")}
          onConfirm={() => void renew()}
        >
          <Button icon={<ReloadOutlined />} loading={busy}>
            {t("Nuovo link")}
          </Button>
        </Popconfirm>
      </Space>
    </Flex>
  );
}
