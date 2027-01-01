import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { cancelRequirementAction, removeRequirementAction } from "@/actions/requirements";
import { ActionForm, FormMessage, SubmitButton } from "@/components/form";
import { DateLeaf } from "@/components/date-leaf";
import { ShareButton } from "@/components/requirement-tools";
import { CancelBooking, ContactButtons, describeRequirement, StateBadge, StepButton } from "@/components/requirements";
import { Page } from "@/components/ui";
import { isActiveAdmin, requireApproved } from "@/lib/auth";
import { today } from "@/lib/calendar";
import { getLang, getT } from "@/lib/i18n";
import { getCurrentUser } from "@/lib/session";
import { idSchema } from "@/lib/validation";
import { getRequirement } from "@/services/requirements";

export default async function RequirementPage({ params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id).data;
  if (!id) notFound();
  // People arrive here from links shared on WhatsApp, so bring them back after logging in.
  if (!(await getCurrentUser())) redirect(`/login?next=/requirements/${id.toLowerCase()}`);
  const user = await requireApproved();
  const r = await getRequirement(id, { id: user.id, isAdmin: isActiveAdmin(user) });
  if (!r) notFound();
  const [t, lang, text] = await Promise.all([getT(), getLang(), describeRequirement(r)]);
  const open = r.state === "open";
  const upcoming = r.day >= today();
  const mayOffer = open && !r.isPoster
    && (!r.mine || (!r.mine.byPoster && (r.mine.status === "declined" || r.mine.status === "cancelled")));
  return (
    <Page title={text.work}>
      <section className="overflow-hidden rounded-xl bg-white sm:grid sm:grid-cols-[13rem_minmax(0,1fr)]">
        <DateLeaf day={r.day} lang={lang} className="border-dashed border-line text-[1.5rem] max-sm:border-b-2 sm:border-r-2 sm:text-[1.9rem]" />
        <div className="grid content-start justify-items-start gap-3 p-5 sm:p-7">
          <StateBadge state={r.state} />
          <p className="text-xl font-semibold">{[r.area, text.place].filter(Boolean).join(", ")}</p>
          <p>{t("req_people")}: {r.peopleNeeded}. {t("req_places")} {Math.max(0, r.peopleNeeded - r.confirmed)}</p>
          {r.note && <p className="max-w-prose whitespace-pre-line">{r.note}</p>}
          <p>{t("req_posted_by")}: <Link href={`/members/${r.posterId}`} prefetch={false}>{r.posterName}</Link></p>
          <div className="flex flex-wrap gap-2">
            {open && <ShareButton text={`KPA: ${text.work}, ${text.date}, ${text.place}`} />}
            {r.isPoster && <Link href={`/requirements/new?copy=${r.id}`} className="btn btn-quiet">{t("req_copy")}</Link>}
          </div>
        </div>
      </section>

      {!r.isPoster && (r.mine || mayOffer) && (
        // The key drops old messages once the status has changed.
        <section key={r.mine?.status} className="panel grid justify-items-start gap-4">
          {r.mine && <h2>{t(`bm_${r.mine.status}`)}</h2>}
          {r.posterContact && <ContactButtons {...r.posterContact} />}
          {mayOffer && <StepButton requirementId={r.id} step="offer" label="bk_offer" />}
          {r.mine?.status === "interested" && open && <StepButton requirementId={r.id} step="decline" label="bk_withdraw" quiet />}
          {r.mine?.status === "selected" && (
            <div className="flex flex-wrap gap-3">
              {open && <StepButton requirementId={r.id} step="accept" label="bk_accept" />}
              {upcoming && <StepButton requirementId={r.id} step="decline" label="bk_decline" quiet />}
            </div>
          )}
          {r.mine?.status === "confirmed" && upcoming && <CancelBooking requirementId={r.id} />}
        </section>
      )}

      {r.isPoster && (
        <section className="panel grid gap-4">
          <h2>{t("req_people_list")}</h2>
          {r.people.length === 0 && <p className="text-muted">{t("req_people_none")}</p>}
          <ul className="divide-y divide-line">
            {r.people.map((p) => (
              <li key={`${p.bookingId}-${p.status}`} className="grid justify-items-start gap-3 py-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-8">
                <p className="text-lg lg:col-span-2">
                  {p.active ? <Link href={`/members/${p.memberId}`} prefetch={false} className="font-semibold">{p.fullName}</Link> : <strong>{p.fullName}</strong>}
                  {": "}<strong className={p.status === "confirmed" ? "text-good" : ""}>{t(`bp_${p.status}`)}</strong>
                </p>
                {p.mobile ? <ContactButtons mobile={p.mobile} /> : <p className="text-muted">{t("req_inactive_member")}</p>}
                <div className="flex flex-wrap gap-3">
                  {open && p.active && (p.status === "interested" || (p.byPoster && (p.status === "not_selected" || p.status === "cancelled"))) && (
                    <StepButton requirementId={r.id} memberId={p.memberId} step="select" label="bk_select" />
                  )}
                  {upcoming && (p.status === "interested" || p.status === "selected") && (
                    <StepButton requirementId={r.id} memberId={p.memberId} step="reject" label="bk_reject" quiet />
                  )}
                  {upcoming && p.status === "confirmed" && <CancelBooking requirementId={r.id} memberId={p.memberId} />}
                </div>
              </li>
            ))}
          </ul>
          {open && <div><Link href={`/members?date=${r.day}`} className="btn btn-quiet">{t("nav_search")}</Link></div>}
        </section>
      )}

      {r.status === "open" && ((r.isPoster && upcoming) || isActiveAdmin(user)) && (
        <details className="panel">
          <summary className="cursor-pointer font-semibold text-bad">{t(r.isPoster ? "req_cancel" : "req_remove")}</summary>
          <ActionForm action={r.isPoster ? cancelRequirementAction : removeRequirementAction} className="grid justify-items-start gap-3 pt-3">
            <input type="hidden" name="requirementId" value={r.id} />
            <p className="text-muted">{t("req_cancel_note")}</p>
            <FormMessage />
            <SubmitButton label={r.isPoster ? "req_cancel" : "req_remove"} className="btn btn-danger" />
          </ActionForm>
        </details>
      )}
    </Page>
  );
}
