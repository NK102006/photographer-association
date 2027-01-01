import Link from "next/link";
import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/register-form";
import { Welcome } from "@/components/welcome";
import { homeFor } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { getCurrentUser } from "@/lib/session";
import { getChoices } from "@/services/lists";

export default async function RegisterPage() {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user));
  const [t, cities, categories] = await Promise.all([getT(), getChoices("cities"), getChoices("categories")]);
  return (
    <Welcome title={t("register_title")} intro={t("register_intro")}>
      <div className="panel"><RegisterForm choices={{ cities, categories }} /></div>
      <p>{t("register_have_account")} <Link href="/login">{t("login")}</Link></p>
    </Welcome>
  );
}
