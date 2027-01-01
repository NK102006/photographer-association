import { Calendar } from "@/components/calendar";
import { Page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { today } from "@/lib/calendar";
import { getT } from "@/lib/i18n";
import { getCalendar } from "@/services/calendar";

export default async function CalendarPage() {
  const user = await requireUser();
  const [t, marks] = await Promise.all([getT(), getCalendar(user.id)]);
  return (
    <Page title={t("nav_calendar")} intro={t("cal_intro")}>
      <div className="panel max-w-5xl"><Calendar marks={marks} today={today()} editable /></div>
    </Page>
  );
}
