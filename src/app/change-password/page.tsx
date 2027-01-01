import { changePasswordAction } from "@/actions/auth";
import { ActionForm, FormMessage, SubmitButton, TextField } from "@/components/form";
import { Page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/i18n";

export default async function ChangePasswordPage() {
  const user = await requireUser({ allowTemporaryPassword: true });
  const t = await getT();
  return (
    <Page title={t("pw_title")} intro={t(user.mustChangePassword ? "pw_must" : "pw_note")} narrow>
      <div className="panel">
        <ActionForm action={changePasswordAction}>
          <TextField name="current" label="f_password_current" type="password" autoComplete="current-password" />
          <TextField name="password" label="f_password_new" hint={user.role === "admin" ? "f_password_hint" : "f_password_hint_own"} type="password" autoComplete="new-password" />
          <TextField name="passwordConfirm" label="f_password_confirm" type="password" autoComplete="new-password" />
          <FormMessage />
          <SubmitButton label="save" />
        </ActionForm>
      </div>
    </Page>
  );
}
