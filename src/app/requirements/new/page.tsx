import { createRequirementAction } from "@/actions/requirements";
import { ActionForm, FormMessage, SelectField, SubmitButton, TextArea, TextField } from "@/components/form";
import { Page } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { lastDay, today } from "@/lib/calendar";
import { getLang, getT } from "@/lib/i18n";
import { idSchema } from "@/lib/validation";
import { getChoices } from "@/services/lists";
import { getForCopy } from "@/services/requirements";

export default async function NewRequirementPage({ searchParams }: {
  searchParams: Promise<{ copy?: string | string[] }>;
}) {
  const user = await requireApproved();
  const copyId = idSchema.safeParse((await searchParams).copy).data;
  const [t, lang, categories, cities, source] = await Promise.all([
    getT(), getLang(), getChoices("categories"), getChoices("cities"), copyId ? getForCopy(user.id, copyId) : null,
  ]);
  const options = (items: typeof cities) => items.map((i) => ({ value: i.id, label: lang === "gu" ? i.nameGu : i.nameEn }));
  // A category or city hidden since then cannot be offered again.
  const kept = (items: typeof cities, id?: number) => (items.some((i) => i.id === id) ? id : undefined);
  return (
    <Page title={t("req_new")} intro={t("req_new_intro")} narrow>
      <div className="panel">
        <ActionForm action={createRequirementAction}>
          <TextField name="day" label="s_date" type="date" min={today()} max={lastDay()} />
          <SelectField name="categoryId" label="s_work" placeholder="choose" options={options(categories)} defaultValue={kept(categories, source?.categoryId)} />
          <SelectField name="cityId" label="f_city" placeholder="f_city_choose" options={options(cities)} defaultValue={kept(cities, source?.cityId)} />
          <TextField name="area" label="f_area" optional maxLength={80} defaultValue={source?.area ?? ""} />
          <TextField name="peopleNeeded" label="req_people" inputMode="numeric" maxLength={2} defaultValue={source?.peopleNeeded ?? 1} />
          <TextArea name="note" label="req_note" hint="req_note_hint" optional maxLength={600} defaultValue={source?.note ?? ""} />
          <p className="text-muted">{t("req_no_pay")}</p>
          <FormMessage />
          <SubmitButton label="req_post" />
        </ActionForm>
      </div>
    </Page>
  );
}
