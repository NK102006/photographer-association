import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar, Page, StatusBadge } from "@/components/ui";
import { isApproved, requireUser } from "@/lib/auth";
import { lastDay, today } from "@/lib/calendar";
import type { MessageKey } from "@/lib/dictionary";
import { getT } from "@/lib/i18n";
import { getMember } from "@/services/members";
import { getCalendar } from "@/services/calendar";
import { getPortfolio } from "@/services/portfolio";
import { getEquipment } from "@/services/equipment";
import { PendingOverview } from "@/components/requirements";

export default async function HomePage() {
  const user = await requireUser();
  const [t, member, equipment, calendar, { photos, videos }] = await Promise.all([
    getT(), getMember(user.id), getEquipment(user.id), getCalendar(user.id), getPortfolio(user.id),
  ]);
  if (!member) notFound();
  const { profile } = member;
  const approved = isApproved(user);
  const checks: [boolean, MessageKey, string?][] = [
    [!member.photoAt, "todo_photo"],
    [profile.experienceYears === null, "todo_experience"],
    [!profile.software.length, "todo_software"],
    [!profile.instagram && !profile.facebook, "todo_social"],
    [!profile.bio, "todo_bio"],
    [!equipment.length, "todo_equipment", "/equipment"],
    [!Object.keys(calendar).length, "todo_calendar", "/calendar"],
    ...(approved ? [[!photos.length && !videos.length, "todo_portfolio", "/portfolio"] satisfies [boolean, MessageKey, string]] : []),
  ];
  const todo = checks.filter(([missing]) => missing);
  const about = (
    <>
      <section className="panel flex flex-wrap items-center gap-4">
        <Avatar userId={user.id} name={profile.fullName} photoAt={member.photoAt} size="size-20 rounded-lg" />
        <div className="grid min-w-36 flex-1 justify-items-start gap-2">
          <StatusBadge status={user.status} />
          {user.status !== "suspended" && <p className="leading-snug">{t(`home_${user.status}`)}</p>}
          {user.statusReason && <p><strong>{t("reason")}:</strong> {user.statusReason}</p>}
        </div>
      </section>
      <section className="panel grid gap-4">
        <h2>{t(todo.length ? "home_todo" : "home_done")}</h2>
        {todo.length > 0 && (
          <>
            <div className="flex items-center gap-3">
              <span aria-hidden className="grid flex-1 grid-flow-col gap-1">
                {checks.map(([, key], i) => <span key={key} className={`h-2.5 rounded-sm ${i < checks.length - todo.length ? "bg-good" : "bg-line"}`} />)}
              </span>
              <span className="font-semibold tabular-nums">{checks.length - todo.length} / {checks.length}</span>
            </div>
            <ul className="divide-y divide-line">
              {todo.map(([, key, href = "/profile"]) => <li key={key}><Link href={href} className="flex min-h-11 items-center py-2 leading-snug">{t(key)}</Link></li>)}
            </ul>
          </>
        )}
        <div><Link href="/profile" className="btn btn-quiet">{t("edit_profile")}</Link></div>
      </section>
    </>
  );
  return (
    <Page title={`${t("home_hello")}, ${profile.fullName}`}>
      {!approved ? <div className="grid items-start gap-6 lg:grid-cols-2">{about}</div> : (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="grid gap-8"><PendingOverview userId={user.id} /></div>
          <div className="grid gap-4">
            <section className="grid gap-4 rounded-xl bg-teal p-5 text-white sm:p-7">
              <h2>{t("home_free")}</h2>
              <form action="/members" className="grid gap-3">
                <label className="grid gap-1 font-semibold">{t("s_date")}
                  <input type="date" name="date" min={today()} max={lastDay()} defaultValue={today()} className="input border-white font-normal" />
                </label>
                <button className="btn border-marigold bg-marigold text-ink hover:bg-[#ffc548]">{t("search")}</button>
              </form>
              <p className="text-[#d3e3e5]">{t("home_search_note")} <Link href="/members" className="font-semibold text-white">{t("nav_search")}</Link></p>
            </section>
            {about}
          </div>
        </div>
      )}
    </Page>
  );
}
