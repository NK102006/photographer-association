import Link from "next/link";
import { cardGrid, RequirementCard, StateBadge } from "@/components/requirements";
import { Page } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { listMyJobs, stateOf } from "@/services/requirements";

export default async function MyJobsPage() {
  const user = await requireApproved();
  const [t, jobs] = await Promise.all([getT(), listMyJobs(user.id)]);
  return (
    <Page title={t("req_my_jobs")} actions={<Link href="/requirements" className="btn">{t("nav_requirements")}</Link>}>
      {jobs.length === 0 ? <p className="panel">{t("req_no_jobs")}</p> : (
        <ul className={cardGrid}>{jobs.map((job) => (
          <li key={job.id}><RequirementCard item={job}>
            <strong className={job.booking === "confirmed" ? "text-good" : ""}>{t(`bm_${job.booking}`)}</strong>
            {stateOf(job) !== "open" && <StateBadge state={stateOf(job)} />}
          </RequirementCard></li>
        ))}</ul>
      )}
    </Page>
  );
}
