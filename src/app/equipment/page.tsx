import { addEquipmentAction, removeEquipmentAction } from "@/actions/work";
import { EquipmentList } from "@/components/equipment-list";
import { ActionForm, FormMessage, SelectField, SubmitButton, TextField } from "@/components/form";
import { Page } from "@/components/ui";
import { equipmentKind } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { CAMERA_BRANDS, OTHER_BRAND } from "@/lib/validation";
import { getEquipment } from "@/services/equipment";

export default async function EquipmentPage({ searchParams }: {
  searchParams: Promise<{ limit?: string }>;
}) {
  const user = await requireUser();
  const { limit } = await searchParams;
  const [t, items] = await Promise.all([getT(), getEquipment(user.id)]);
  return (
    <Page title={t("nav_equipment")} intro={t("eq_intro")}>
      <div className="grid items-start gap-6 md:grid-cols-2">
        <section className="panel grid gap-5">
          <h2>{t("eq_add")}</h2>
          <ActionForm action={addEquipmentAction} resetOnSuccess className="group grid gap-5">
            <SelectField name="kind" label="eq_kind" placeholder="choose"
              options={equipmentKind.enumValues.map((k) => ({ value: k, label: t(`kind_${k}`) }))} />
            <SelectField name="brand" label="eq_brand" placeholder="choose"
              options={[...CAMERA_BRANDS.map((b) => ({ value: b, label: b })), { value: OTHER_BRAND, label: t("eq_other") }]} />
            {/* Shown only while "Other" is chosen as the brand. */}
            <div className="hidden group-has-[select[name=brand]>option[value=other]:checked]:block">
              <TextField name="brandOther" label="eq_brand_other" maxLength={40} />
            </div>
            <TextField name="model" label="eq_model" hint="eq_model_hint" maxLength={80} />
            <FormMessage />
            <div><SubmitButton label="add" /></div>
          </ActionForm>
        </section>
        <section className="panel grid gap-4">
          <h2>{t("eq_list")}</h2>
          {limit && <p role="alert" className="error">{t("err_rate")}</p>}
          <EquipmentList items={items} action={removeEquipmentAction} />
        </section>
      </div>
    </Page>
  );
}
