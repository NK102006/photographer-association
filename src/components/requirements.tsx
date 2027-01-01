import Link from "next/link";
import type { ReactNode } from "react";
import { myBookingAction, postBookingAction } from "@/actions/requirements";
import { ActionForm, FormMessage, SelectField, SubmitButton } from "@/components/form";
import { DateLeaf } from "@/components/date-leaf";
import { formatDay } from "@/lib/calendar";
import type { MessageKey } from "@/lib/dictionary";
import { getLang, getT } from "@/lib/i18n";
import { listAwaitingReply, listPending, type Requirement, type RequirementState } from "@/services/requirements";

const stateStyle: Record<RequirementState, string> = {
  open: "bg-good-soft text-good", filled: "bg-ink text-white", past: "bg-line text-ink",
  cancelled: "bg-bad-soft text-bad", removed: "bg-bad-soft text-bad", inactive: "bg-line text-ink",
};

export async function StateBadge({ state }: { state: RequirementState }) {
  const t = await getT();
  return <span className={`tag ${stateStyle[state]}`}>{t(`req_state_${state}`)}</span>;
}

/** "Photographer, 12 March 2027, Surat" */
export async function describeRequirement(r: Pick<Requirement, "category" | "city" | "day">) {
  const lang = await getLang();
  const name = (item: { nameEn: string; nameGu: string }) => (lang === "gu" ? item.nameGu : item.nameEn);
  return { work: name(r.category), place: name(r.city), date: formatDay(r.day, lang) };
}

export async function RequirementCard({ item, tag, children }: { item: Requirement; tag?: boolean; children?: ReactNode }) {
  const [t, lang, text] = await Promise.all([getT(), getLang(), describeRequirement(item)]);
  return (
    <Link href={`/requirements/${item.id}`} prefetch={false}
      className="group grid h-full grid-cols-[6.25rem_minmax(0,1fr)] overflow-hidden rounded-xl bg-white text-ink no-underline outline-offset-2 hover:outline-2 hover:outline-teal focus-visible:outline-3 focus-visible:outline-marigold">
      <DateLeaf day={item.day} lang={lang} className="border-r-2 border-dashed border-line" />
      <span className="grid content-start justify-items-start gap-0.5 p-4 leading-normal">
        {tag && <span className="tag mb-1 bg-marigold">{t("req_for_you")}</span>}
        <strong className="text-xl leading-snug group-hover:text-teal">{text.work}</strong>
        <span>{[item.area, text.place].filter(Boolean).join(", ")}</span>
        <span className="text-muted">{t("req_posted_by")}: {item.posterName}</span>
        {children ?? <span className="text-muted">{t("req_places")} {item.peopleNeeded - item.confirmed}</span>}
      </span>
    </Link>
  );
}

export const cardGrid = "grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,21rem),1fr))]";

/** What a member sees first on every visit: invitations to answer, then pending requirements. */
export async function PendingOverview({ userId }: { userId: string }) {
  const [t, replies, pending] = await Promise.all([getT(), listAwaitingReply(userId), listPending(userId, { perPage: 6 })]);
  return (
    <>
      {replies.length > 0 && (
        <section className="grid gap-3">
          <h2>{t("n_reply")}</h2>
          <ul className={cardGrid}>{replies.map((r) => (
            <li key={r.id}><RequirementCard item={r}><span className="font-semibold text-good">{t("bm_selected")}</span></RequirementCard></li>
          ))}</ul>
        </section>
      )}
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2>{t("req_pending")} ({pending.total})</h2>
          <Link href="/requirements/new" className="btn">{t("req_new")}</Link>
        </div>
        {pending.rows.length === 0 ? <p className="panel">{t("req_none")}</p> : (
          <ul className={cardGrid}>{pending.rows.map((r) => <li key={r.id}><RequirementCard item={r} tag={r.matches} /></li>)}</ul>
        )}
        <div><Link href="/requirements" className="btn btn-quiet">{t("req_see_all")}</Link></div>
      </section>
    </>
  );
}

type Step = "offer" | "decline" | "accept" | "cancel" | "select" | "reject";

/** One button that performs one booking step. With `memberId` it acts as the poster. */
export function StepButton({ requirementId, memberId, step, label, quiet }: {
  requirementId: string; memberId?: string; step: Step; label: MessageKey; quiet?: boolean;
}) {
  return (
    <ActionForm action={memberId ? postBookingAction : myBookingAction} className="grid justify-items-start gap-2">
      <input type="hidden" name="requirementId" value={requirementId} />
      {memberId && <input type="hidden" name="memberId" value={memberId} />}
      <input type="hidden" name="step" value={step} />
      <SubmitButton label={label} className={quiet ? "btn btn-quiet" : "btn"} />
      <FormMessage />
    </ActionForm>
  );
}

/** Asks twice: the real button only appears after opening it. */
export async function CancelBooking(props: { requirementId: string; memberId?: string }) {
  const t = await getT();
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-bad">{t("bk_cancel")}</summary>
      <div className="grid gap-2 pt-1"><p className="text-muted">{t("bk_cancel_note")}</p><StepButton {...props} step="cancel" label="bk_cancel" quiet /></div>
    </details>
  );
}

export async function ContactButtons({ mobile }: { mobile: string }) {
  const t = await getT();
  return (
    <div className="flex flex-wrap gap-2">
      <a href={`tel:+91${mobile}`} className="btn btn-quiet">{t("m_call")}: {mobile}</a>
      <a href={`https://wa.me/91${mobile}`} target="_blank" rel="noopener noreferrer" className="btn btn-quiet">WhatsApp</a>
    </div>
  );
}

export async function InviteForm({ memberId, posts }: { memberId: string; posts: Requirement[] }) {
  const t = await getT();
  const options = await Promise.all(posts.map(async (p) => {
    const { work, place, date } = await describeRequirement(p);
    return { value: p.id, label: `${date}, ${work}, ${place}` };
  }));
  return (
    <section className="panel grid justify-items-start gap-4">
      <h2>{t("bk_invite")}</h2>
      {options.length > 0 && (
        <ActionForm action={postBookingAction} className="grid w-full max-w-md gap-3">
          <input type="hidden" name="memberId" value={memberId} />
          <input type="hidden" name="step" value="invite" />
          <SelectField name="requirementId" label="bk_invite_choose" placeholder="choose" options={options} />
          <FormMessage />
          <div><SubmitButton label="bk_invite" /></div>
        </ActionForm>
      )}
      <Link href="/requirements/new">{t("req_new")}</Link>
    </section>
  );
}
