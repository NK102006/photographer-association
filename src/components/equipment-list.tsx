import { getT } from "@/lib/i18n";
import type { EquipmentItem } from "@/services/equipment";

/** Read-only without `action`; with it, every item gets a remove button. */
export async function EquipmentList({ items, action, memberId }: {
  items: EquipmentItem[]; action?: (form: FormData) => Promise<void>; memberId?: string;
}) {
  const t = await getT();
  if (!items.length) return <p className="text-muted">{t("eq_none")}</p>;
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => (
        <li key={item.id} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0">
            <strong className="block leading-snug">{item.brand} {item.model}</strong>
            <span className="hint">{t(`kind_${item.kind}`)}</span>
          </span>
          {action && (
            <form action={action}>
              {memberId && <input type="hidden" name="memberId" value={memberId} />}
              <input type="hidden" name="id" value={item.id} />
              <button className="btn btn-quiet" aria-label={`${t("remove")}: ${item.brand} ${item.model}`}>{t("remove")}</button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}
