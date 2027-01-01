import Link from "next/link";
import { redirect } from "next/navigation";
import { loginAction } from "@/actions/auth";
import { ActionForm, FormMessage, MobileField, SubmitButton, TextField } from "@/components/form";
import { Welcome } from "@/components/welcome";
import { homeFor } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { getCurrentUser } from "@/lib/session";
import { safeNext } from "@/lib/validation";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const user = await getCurrentUser();
  const next = safeNext((await searchParams).next);
  if (user) redirect(next ?? homeFor(user));
  const t = await getT();
  return (
    <Welcome title={t("login_title")}>
      <div className="panel">
        <ActionForm action={loginAction}>
          {next && <input type="hidden" name="next" value={next} />}
          <MobileField name="mobile" label="f_mobile" autoComplete="username" />
          <TextField name="password" label="f_password" type="password" autoComplete="current-password" />
          <FormMessage />
          <SubmitButton label="login" />
        </ActionForm>
      </div>
      <p>{t("login_no_account")} <Link href="/register">{t("register")}</Link></p>
      <p className="text-muted">{t("login_forgot")}</p>
    </Welcome>
  );
}
