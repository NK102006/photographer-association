import { addListItemAction, toggleListItemAction } from "@/actions/admin";
import { ActionForm, FormMessage, SubmitButton, TextField } from "@/components/form";
import { Page } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { getList, type ListName } from "@/services/lists";

export default async function ListsPage() {
  await requireAdmin();
  const [t, categories, cities] = await Promise.all([getT(), getList("categories"), getList("cities")]);
  const lists: [ListName, typeof cities][] = [["categories", categories], ["cities", cities]];
  return (
    <Page title={t("nav_lists")} intro={t("lists_note")}>
      <div className="grid items-start gap-6 md:grid-cols-2">
        {lists.map(([list, items]) => (
          <section key={list} className="panel grid gap-5">
            <h2>{t(list)}</h2>
            <ActionForm action={addListItemAction} resetOnSuccess className="grid gap-3">
              <input type="hidden" name="list" value={list} />
              <TextField name="nameEn" label="name_en" maxLength={60} autoComplete="off" />
              <TextField name="nameGu" label="name_gu" maxLength={60} autoComplete="off" lang="gu" />
              <FormMessage /><div><SubmitButton label="add" /></div>
            </ActionForm>
            <ul className="divide-y divide-line border-t border-line">
              {items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className={item.active ? "" : "text-muted"}>
                    {item.nameEn}, {item.nameGu}{!item.active && ` (${t("hidden")})`}
                  </span>
                  <form action={toggleListItemAction}>
                    <input type="hidden" name="list" value={list} />
                    <input type="hidden" name="id" value={item.id} />
                    <input type="hidden" name="active" value={String(!item.active)} />
                    <button className="btn btn-quiet" aria-label={`${t(item.active ? "hide" : "show")}: ${item.nameEn}`}>
                      {t(item.active ? "hide" : "show")}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Page>
  );
}
