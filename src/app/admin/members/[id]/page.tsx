import Link from "next/link";
import { notFound } from "next/navigation";
import {
  changeMobileAction, deleteMemberAction, editMemberAction, removeMemberEquipmentAction, removeMemberPhotoAction,
  resetPasswordAction, setStatusAction,
} from "@/actions/admin";
import { removeMemberItemAction } from "@/actions/portfolio";
import { ActionForm, Checkbox, FormMessage, MobileField, SubmitButton, TextField } from "@/components/form";
import { PhotoGrid, VideoList } from "@/components/portfolio";
import { ProfileForm } from "@/components/profile-form";
import { Avatar, Page, StatusBadge } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import type { MessageKey } from "@/lib/dictionary";
import { getT } from "@/lib/i18n";
import { idSchema, SOFTWARE } from "@/lib/validation";
import { getChoices } from "@/services/lists";
import { getMember, type NewStatus } from "@/services/members";
import { getPortfolio } from "@/services/portfolio";
import { getEquipment } from "@/services/equipment";
import { EquipmentList } from "@/components/equipment-list";

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const id = idSchema.safeParse((await params).id).data;
  const member = id ? await getMember(id) : null;
  if (!member || member.role !== "member") notFound();
  const t = await getT();
  const { profile, categoryIds } = member;
  const [{ photos, videos }, equipment, cities, categories] = await Promise.all([
    getPortfolio(member.id), getEquipment(member.id),
    getChoices("cities", profile.cityId ? [profile.cityId] : []), getChoices("categories", categoryIds),
  ]);
  const memberId = <input type="hidden" name="memberId" value={member.id} />;
  const remove = { action: removeMemberItemAction, memberId: member.id };
  const approveLabel: MessageKey = member.status === "pending" ? "approve"
    : member.status === "suspended" ? "reactivate" : "approve_anyway";
  const negative: [NewStatus, MessageKey] | null = member.status === "pending" ? ["rejected", "reject"]
    : member.status === "approved" ? ["suspended", "suspend"] : null;
  return (
    <Page title={profile.fullName}>
      <Link href="/admin">{t("back")}</Link>
      {/* The key resets the forms and their messages once the status has changed. */}
      <section key={member.status} className="panel grid gap-6">
        <div className="flex flex-wrap items-center gap-6">
          <Avatar userId={member.id} name={profile.fullName} photoAt={member.photoAt} />
          <div className="grid justify-items-start gap-2">
            <StatusBadge status={member.status} />
            <p>{t("f_mobile")}: <a href={`tel:+91${member.mobile}`}>{member.mobile}</a></p>
            {member.status === "approved" && <Link href={`/members/${member.id}`}>{t("m_public")}</Link>}
            {member.statusReason && <p><strong>{t("reason")}:</strong> {member.statusReason}</p>}
          </div>
        </div>
        {member.status !== "approved" && (
          <ActionForm action={setStatusAction} className="grid justify-items-start gap-3">
            {memberId}<input type="hidden" name="status" value="approved" />
            <Checkbox name="called" label="approve_called" />
            <FormMessage /><SubmitButton label={approveLabel} />
          </ActionForm>
        )}
        {negative && (
          <ActionForm action={setStatusAction} className="grid max-w-md gap-3 border-t border-line pt-5">
            {memberId}<input type="hidden" name="status" value={negative[0]} />
            {negative[0] === "suspended" && <p className="text-muted">{t("suspend_note")}</p>}
            <TextField name="reason" label="reason" hint="reason_hint" maxLength={300} />
            <FormMessage />
            <div><SubmitButton label={negative[1]} className="btn btn-danger" /></div>
          </ActionForm>
        )}
      </section>

      <section className="panel grid gap-6">
        <h2>{t("admin_edit")}</h2>
        {member.photoAt && (
          <ActionForm action={removeMemberPhotoAction} className="grid justify-items-start gap-3">
            {memberId}<FormMessage /><SubmitButton label="photo_remove" className="btn btn-quiet" />
          </ActionForm>
        )}
        <ProfileForm action={editMemberAction} memberId={member.id} profile={profile} categoryIds={categoryIds}
          choices={{ cities, categories }} softwareOptions={SOFTWARE} />
      </section>

      <section className="panel grid gap-4">
        <h2>{t("nav_equipment")}</h2>
        <EquipmentList items={equipment} action={removeMemberEquipmentAction} memberId={member.id} />
      </section>

      {photos.length + videos.length > 0 && (
        <section className="panel grid gap-5">
          <h2>{t("pf_title")}</h2>
          {photos.length > 0 && <PhotoGrid photos={photos} owner={profile.fullName} remove={remove} />}
          {videos.length > 0 && <VideoList videos={videos} remove={remove} />}
        </section>
      )}

      <section className="panel grid gap-7">
        <h2>{t("admin_account")}</h2>
        <ActionForm action={changeMobileAction} className="grid max-w-md gap-3">
          {memberId}
          <MobileField name="mobile" label="admin_change_mobile" defaultValue={member.mobile} autoComplete="off" />
          <Checkbox name="called" label="change_called" />
          <FormMessage /><div><SubmitButton label="save" className="btn btn-quiet" /></div>
        </ActionForm>
        <ActionForm action={resetPasswordAction} className="grid justify-items-start gap-3 border-t border-line pt-6">
          {memberId}<p className="max-w-prose text-muted">{t("admin_reset_note")}</p>
          <FormMessage /><SubmitButton label="admin_reset_pw" className="btn btn-quiet" />
        </ActionForm>
        <ActionForm action={deleteMemberAction} className="grid justify-items-start gap-3 border-t border-line pt-6">
          {memberId}<p className="max-w-prose text-muted">{t("admin_delete_note")}</p>
          <Checkbox name="confirm" label="admin_delete_confirm" />
          <FormMessage /><SubmitButton label="admin_delete" className="btn btn-danger" />
        </ActionForm>
      </section>
    </Page>
  );
}
