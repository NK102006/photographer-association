import { notFound } from "next/navigation";
import { saveProfileAction } from "@/actions/profile";
import { PhotoUploader } from "@/components/photo-uploader";
import { ProfileForm } from "@/components/profile-form";
import { Avatar, Page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { SOFTWARE } from "@/lib/validation";
import { getChoices } from "@/services/lists";
import { getMember } from "@/services/members";

export default async function ProfilePage() {
  const user = await requireUser();
  const [t, member] = await Promise.all([getT(), getMember(user.id)]);
  if (!member) notFound();
  const { profile, categoryIds } = member;
  const [cities, categories] = await Promise.all([
    getChoices("cities", profile.cityId ? [profile.cityId] : []), getChoices("categories", categoryIds),
  ]);
  return (
    <Page title={t("nav_profile")} narrow>
      <div className="panel">
        <PhotoUploader hasPhoto={!!member.photoAt}
          avatar={<Avatar userId={user.id} name={profile.fullName} photoAt={member.photoAt} />} />
      </div>
      <div className="panel">
        <p className="font-semibold">{t("f_mobile")}: +91 {member.mobile}</p>
        <p className="hint mb-7">{t("f_mobile_fixed")}</p>
        <ProfileForm action={saveProfileAction} profile={profile} categoryIds={categoryIds}
          choices={{ cities, categories }} softwareOptions={SOFTWARE} />
      </div>
    </Page>
  );
}
