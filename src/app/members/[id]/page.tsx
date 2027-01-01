import { notFound } from "next/navigation";
import { Calendar } from "@/components/calendar";
import { EquipmentList } from "@/components/equipment-list";
import { Avatar, Page } from "@/components/ui";
import { isActiveAdmin, requireApproved } from "@/lib/auth";
import { today } from "@/lib/calendar";
import { getLang, getT } from "@/lib/i18n";
import { idSchema } from "@/lib/validation";
import { getCalendar } from "@/services/calendar";
import { getListedMember } from "@/services/directory";
import { getEquipment } from "@/services/equipment";
import { PhotoGrid, VideoList } from "@/components/portfolio";
import { InviteForm } from "@/components/requirements";
import { mayViewContact } from "@/services/log";
import { getPortfolio } from "@/services/portfolio";
import { listInvitable } from "@/services/requirements";

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireApproved();
  const id = idSchema.safeParse((await params).id).data;
  if (!id) notFound();
  const t = await getT();
  if (viewer.id !== id && !isActiveAdmin(viewer) && !(await mayViewContact(viewer.id))) {
    return <Page title={t("nav_search")}><p className="panel">{t("err_rate")}</p></Page>;
  }
  const member = await getListedMember(id);
  if (!member) notFound();
  const [lang, { photos, videos }, equipment, marks, posts] = await Promise.all([
    getLang(), getPortfolio(id), getEquipment(id), getCalendar(id), viewer.id === id ? null : listInvitable(viewer.id),
  ]);
  const name = (item: { nameEn: string; nameGu: string }) => (lang === "gu" ? item.nameGu : item.nameEn);
  const external = { target: "_blank", rel: "noopener noreferrer" };
  return (
    <Page title={member.fullName}>
      <section className="panel flex flex-wrap items-center gap-6">
        <Avatar userId={id} name={member.fullName} photoAt={member.photoAt} size="size-36 rounded-lg sm:size-48" />
        <div className="grid min-w-60 flex-1 gap-2">
          <p className="text-xl font-semibold">{member.categories.map(name).join(", ")}</p>
          <p>{[member.area, member.city && name(member.city)].filter(Boolean).join(", ")}</p>
          {member.experienceYears !== null && <p>{member.experienceYears} {t("m_years")}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <a href={`tel:+91${member.mobile}`} className="btn">{t("m_call")}: {member.mobile}</a>
            <a href={`https://wa.me/91${member.mobile}`} {...external} className="btn btn-quiet">WhatsApp</a>
          </div>
          <p className="flex flex-wrap gap-x-5">
            {member.email && <a href={`mailto:${member.email}`}>{member.email}</a>}
            {member.instagram && <a href={member.instagram} {...external}>Instagram</a>}
            {member.facebook && <a href={member.facebook} {...external}>Facebook</a>}
          </p>
        </div>
      </section>
      {posts && <InviteForm memberId={id} posts={posts} />}
      {photos.length + videos.length > 0 && (
        <section className="panel grid gap-5">
          <h2>{t("pf_title")}</h2>
          {photos.length > 0 && <PhotoGrid photos={photos} owner={member.fullName} />}
          {videos.length > 0 && <VideoList videos={videos} />}
        </section>
      )}
      <div className="grid items-start gap-6 md:grid-cols-2">
        <div className="grid gap-6">
          {member.bio && (
            <section className="panel grid gap-3"><h2>{t("m_about")}</h2><p className="whitespace-pre-line">{member.bio}</p></section>
          )}
          <section className="panel grid gap-3"><h2>{t("nav_equipment")}</h2><EquipmentList items={equipment} /></section>
          {member.software.length > 0 && (
            <section className="panel grid gap-3"><h2>{t("f_software")}</h2><p>{member.software.join(", ")}</p></section>
          )}
        </div>
        <section className="panel"><Calendar marks={marks} today={today()} /></section>
      </div>
    </Page>
  );
}
