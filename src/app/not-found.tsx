import { Page } from "@/components/ui";
import { getT } from "@/lib/i18n";

export default async function NotFound() {
  const t = await getT();
  return <Page title={t("not_found")} narrow><p>{t("not_found_body")}</p></Page>;
}
