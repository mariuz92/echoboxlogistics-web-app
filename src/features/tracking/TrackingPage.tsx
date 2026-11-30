import { useParams } from "react-router";
import { Flex, Typography } from "antd";
import { brand } from "../../config/theme";
import { CONFIG } from "../../config/configuration";
import { Brand } from "../../layout/Brand";
import { LanguageSwitch } from "../../i18n/LanguageSwitch";
import { usePageTitle } from "../../shared/hooks/usePageTitle";
import { TrackingView } from "./TrackingView";
import { t } from "../../i18n";

/** /track/<token>: the guide's page for one order, reachable from the link they were given (no login). */
export default function TrackingPage() {
  const { token = "" } = useParams();
  usePageTitle(t("Segui il tuo ordine"));

  return (
    <Flex
      vertical
      align="center"
      gap={20}
      style={{ minHeight: "100vh", padding: "24px 16px 40px", background: `linear-gradient(180deg, ${brand.navy} 0, ${brand.navy} 220px, transparent 220px)` }}
    >
      <div style={{ alignSelf: "flex-end" }}>
        <LanguageSwitch onDark />
      </div>
      <Brand to={false} onDark />
      <div style={{ width: "100%", maxWidth: 640 }}>
        <TrackingView token={token} />
      </div>
      <Typography.Text type="secondary" style={{ fontSize: 13 }}>
        © {new Date().getFullYear()} {CONFIG.appName}
      </Typography.Text>
    </Flex>
  );
}
