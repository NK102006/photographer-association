import Link from "next/link";
import { Page } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import type { MessageKey } from "@/lib/dictionary";
import { getLang, getT } from "@/lib/i18n";
import { rowIdSchema } from "@/lib/validation";
import { listLog } from "@/services/log";

const WARNINGS = ["view_limit_reached", "invite_limit_reached", "login_failures"];
/** Who to name for entries that never have an account behind them. */
const NOBODY: Record<string, MessageKey> = { admin_created_or_reset: "log_system", login_failures: "log_unknown_person" };

export default async function LogPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  await requireAdmin();
  const page = Math.min(rowIdSchema.safeParse((await searchParams).page).data ?? 1, 10_000);
  const [t, lang, { rows, hasNext }] = await Promise.all([getT(), getLang(), listLog(page)]);
  const date = new Intl.DateTimeFormat(lang === "gu" ? "gu-IN" : "en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
  return (
    <Page title={t("nav_log")} intro={t("log_intro")}>
      {rows.length === 0 ? <p className="panel">{t("log_none")}</p> : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl bg-white">
          {rows.map((row) => (
            <li key={row.id} className={`px-5 py-4 ${WARNINGS.includes(row.action) ? "bg-[#fff3d6]" : ""}`}>
              <span className="hint block">{date.format(row.createdAt)}</span>
              {row.actorName && row.targetId === row.actorId
                ? <Link href={`/admin/members/${row.targetId}`} prefetch={false} className="font-bold">{row.actorName}</Link>
                : <strong>{row.actorName ?? t(NOBODY[row.action] ?? "log_deleted")}</strong>}{" "}
              {t(`log_${row.action}` as MessageKey)}
              {row.targetId && row.targetId !== row.actorId && row.action !== "member_deleted" && (
                <>{" "}{row.targetName ? <Link href={`/admin/members/${row.targetId}`} prefetch={false}>{row.targetName}</Link> : t("log_deleted")}</>
              )}
              {row.detail && <span className="text-muted"> ({row.detail})</span>}
            </li>
          ))}
        </ul>
      )}
      <nav className="flex justify-between gap-4">
        {page > 1 ? <Link className="btn btn-quiet" href={`/admin/log?page=${page - 1}`}>{t("prev")}</Link> : <span />}
        {hasNext && <Link className="btn btn-quiet" href={`/admin/log?page=${page + 1}`}>{t("next")}</Link>}
      </nav>
    </Page>
  );
}
