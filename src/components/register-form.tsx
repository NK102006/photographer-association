"use client";

import { registerAction } from "@/actions/auth";
import {
  ActionForm, Checkbox, CheckboxGroup, FormMessage, MobileField, SelectField, SubmitButton, TextField,
} from "./form";
import { type Choices, useNames } from "./profile-form";

export function RegisterForm({ choices }: { choices: Choices }) {
  const names = useNames();
  return (
    <ActionForm action={registerAction}>
      <TextField name="fullName" label="f_full_name" maxLength={80} autoComplete="name" />
      <MobileField name="mobile" label="f_mobile" hint="f_mobile_hint" autoComplete="username" />
      <TextField name="email" label="f_email" optional type="email" autoComplete="email" />
      <SelectField name="cityId" label="f_city" placeholder="f_city_choose" options={names(choices.cities)} />
      <CheckboxGroup name="categoryIds" label="f_categories" hint="f_categories_hint" options={names(choices.categories)} />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField name="password" label="f_password" hint="f_password_hint_own" type="password" autoComplete="new-password" />
        <TextField name="passwordConfirm" label="f_password_confirm" type="password" autoComplete="new-password" />
      </div>
      <Checkbox name="consent" label="f_consent" />
      <FormMessage />
      <SubmitButton label="register" />
    </ActionForm>
  );
}
