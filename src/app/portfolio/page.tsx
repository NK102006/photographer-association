import Link from "next/link";
import { addVideoAction, removeItemAction } from "@/actions/portfolio";
import { ActionForm, FormMessage, SubmitButton, TextField } from "@/components/form";
import { PhotoGrid, VideoList } from "@/components/portfolio";
import { PortfolioUploader } from "@/components/portfolio-uploader";
import { Page } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { getPortfolio, MAX_PHOTOS, MAX_VIDEOS } from "@/services/portfolio";

export default async function PortfolioPage() {
  const user = await requireApproved();
  const [t, { photos, videos }] = await Promise.all([getT(), getPortfolio(user.id)]);
  const remove = { action: removeItemAction };
  return (
    <Page title={t("nav_portfolio")} intro={t("pf_intro")}
      actions={<Link href={`/members/${user.id}`} className="btn btn-quiet">{t("pf_view")}</Link>}>
      <section className="panel grid gap-5">
        <h2>{t("pf_photos")} <span className="font-normal text-muted tabular-nums">{photos.length} / {MAX_PHOTOS}</span></h2>
        <p className="hint max-w-prose">{t("pf_photos_hint")}</p>
        <PortfolioUploader room={MAX_PHOTOS - photos.length} />
        {photos.length > 0 && <PhotoGrid photos={photos} owner={user.fullName} remove={remove} />}
      </section>
      <section className="panel grid gap-5">
        <h2>{t("pf_videos")} <span className="font-normal text-muted tabular-nums">{videos.length} / {MAX_VIDEOS}</span></h2>
        <div className="grid items-start gap-x-10 gap-y-6 md:grid-cols-2">
          <ActionForm action={addVideoAction} resetOnSuccess>
            <TextField name="title" label="pf_video_title" hint="pf_video_title_hint" maxLength={80} />
            <TextField name="link" label="pf_video_link" hint="pf_video_link_hint" inputMode="url" maxLength={500} />
            <FormMessage />
            <div><SubmitButton label="add" /></div>
          </ActionForm>
          {videos.length > 0 ? <VideoList videos={videos} remove={remove} /> : <p className="text-muted">{t("pf_no_videos")}</p>}
        </div>
      </section>
    </Page>
  );
}
