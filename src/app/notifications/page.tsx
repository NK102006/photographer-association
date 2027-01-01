import { cardGrid, PendingOverview, RequirementCard } from "@/components/requirements";
import { MarkSeen } from "@/components/requirement-tools";
import { Page } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { listUpdates } from "@/services/requirements";

// Read before the lists are loaded, so anything newer stays unread.
const now = () => Date.now();

export default async function NotificationsPage() {
  const user = await requireApproved();
  const until = now();
  const [t, all] = await Promise.all([getT(), listUpdates(user.id)]);
  // Invitations have their own section at the top.
  const updates = all.filter((u) => u.posterId === user.id || u.booking !== "selected");
  return (
    <Page title={t("nav_notifications")}>
      <MarkSeen until={until} />
      <PendingOverview userId={user.id} />
      <section className="grid gap-3">
        <h2>{t("n_updates")}</h2>
        {updates.length === 0 ? <p className="panel">{t("n_none")}</p> : (
          <ul className={cardGrid}>{updates.map((u) => (
            <li key={u.bookingId}><RequirementCard item={u}>
              <strong className={u.booking === "confirmed" ? "text-good" : ""}>
                {u.posterId === user.id ? `${u.memberName}: ${t(`bp_${u.booking}`)}` : t(`bm_${u.booking}`)}
              </strong>
            </RequirementCard></li>
          ))}</ul>
        )}
      </section>
    </Page>
  );
}
