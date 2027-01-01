"use client";

import type { ReactNode } from "react";
import type { MessageKey } from "@/lib/dictionary";
import type { FormState } from "@/lib/form-state";
import type { ListItem } from "@/services/lists";
import {
  ActionForm, CheckboxGroup, FormMessage, SelectField, SubmitButton, TextArea, TextField,
} from "./form";
import { useLang, useT } from "./i18n-provider";

export type Choices = { cities: ListItem[]; categories: ListItem[] };

export function useNames() {
  const lang = useLang();
  return (items: ListItem[]) => items.map((i) => ({ value: i.id, label: lang === "gu" ? i.nameGu : i.nameEn }));
}

function Section({ title, children }: { title: MessageKey; children: ReactNode }) {
  const t = useT();
  return (
    <section className="grid gap-5 border-t border-line pt-6 first-of-type:border-0 first-of-type:pt-0">
      <h2>{t(title)}</h2>
      {children}
    </section>
  );
}

const pair = "grid gap-5 sm:grid-cols-2";

export function ProfileForm({ action, memberId, profile, categoryIds, choices, softwareOptions }: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  memberId?: string;
  profile: {
    fullName: string; email: string | null; instagram: string | null;
    facebook: string | null; cityId: number | null; area: string | null;
    experienceYears: number | null; bio: string | null; software: string[];
  };
  categoryIds: number[];
  choices: Choices;
  softwareOptions: readonly string[];
}) {
  const names = useNames();
  const otherSoftware = profile.software.filter((s) => !softwareOptions.includes(s));
  return (
    <ActionForm action={action} className="grid gap-7">
      {memberId && <input type="hidden" name="memberId" value={memberId} />}
      <Section title="sec_personal">
        <TextField name="fullName" label="f_full_name" defaultValue={profile.fullName} maxLength={80} autoComplete="name" />
        <div className={pair}>
          <SelectField name="cityId" label="f_city" placeholder="f_city_choose"
            defaultValue={profile.cityId} options={names(choices.cities)} />
          <TextField name="area" label="f_area" optional defaultValue={profile.area ?? ""} maxLength={80} />
        </div>
      </Section>
      <Section title="sec_contact">
        <div className={pair}>
          <TextField name="email" label="f_email" optional type="email" defaultValue={profile.email ?? ""} autoComplete="email" />
          <TextField name="instagram" label="f_instagram" hint="f_instagram_hint" optional defaultValue={profile.instagram ?? ""} autoCapitalize="none" />
          <TextField name="facebook" label="f_facebook" hint="f_facebook_hint" optional defaultValue={profile.facebook ?? ""} autoCapitalize="none" />
        </div>
      </Section>
      <Section title="sec_work">
        <CheckboxGroup name="categoryIds" label="f_categories" hint="f_categories_hint"
          options={names(choices.categories)} selected={categoryIds} />
        <div className={pair}>
          <TextField name="experienceYears" label="f_experience" optional inputMode="numeric" maxLength={2}
            defaultValue={profile.experienceYears ?? ""} />
        </div>
        <CheckboxGroup name="software" label="f_software"
          options={softwareOptions.map((s) => ({ value: s, label: s }))} selected={profile.software} />
        <TextField name="softwareOther" label="f_software_other" hint="f_software_other_hint" optional
          defaultValue={otherSoftware.join(", ")} />
        <TextArea name="bio" label="f_bio" optional defaultValue={profile.bio ?? ""} maxLength={600} />
      </Section>
      <FormMessage />
      <div><SubmitButton label="save" /></div>
    </ActionForm>
  );
}
