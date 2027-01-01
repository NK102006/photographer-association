import Link from "next/link";
import type { ReactNode } from "react";
import { logoutAction, toggleLanguageAction } from "@/actions/auth";
import { AccountWatch } from "@/components/account-watch";
import { BellLink, type NavGroup, NavGroups, type NavItem, TabBar } from "@/components/nav";
import { isActiveAdmin, isApproved } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { getCurrentUser } from "@/lib/session";
import type { Status } from "@/services/members";
import { countNotifications } from "@/services/requirements";

function Brand({ long }: { long: string }) {
  return (
    <Link href="/" className="mr-auto flex min-h-11 items-center gap-2.5 text-white no-underline">
      <svg aria-hidden viewBox="0 0 32 32" className="size-8 shrink-0" fill="none">
        <path d="M4 11V4h7M21 4h7v7M28 21v7h-7M11 28H4v-7" stroke="var(--color-marigold)" strokeWidth="3" /><circle cx="16" cy="16" r="5" fill="#fff" />
      </svg>
      <span className="text-2xl font-extrabold">KPA</span>
      <span className="text-[0.9375rem] leading-tight max-[359px]:hidden">{long}</span>
    </Link>
  );
}

const plain = "min-h-11 cursor-pointer rounded-lg px-3 font-semibold whitespace-nowrap text-white hover:bg-white/10";

/** The navigation around every page: a sidebar on large screens, a top bar and tabs on small ones. */
export async function SiteFrame({ children }: { children: ReactNode }) {
  const [t, user] = await Promise.all([getT(), getCurrentUser()]);
  const unread = user && isApproved(user) ? await countNotifications(user.id) : null;

  const language = <form action={toggleLanguageAction}><button className={plain}>{t("lang_switch")}</button></form>;
  const logout = user && <form action={logoutAction}><button className={plain}>{t("logout")}</button></form>;
  // The key starts it afresh when this tab itself logs in as somebody else.
  const watch = user && <AccountWatch key={user.id} userId={user.id} />;
  const skip = (
    <a href="#content" className="sr-only z-30 bg-marigold font-semibold text-ink focus:not-sr-only focus:px-4 focus:py-2 focus:fixed focus:top-2 focus:left-2">
      {t("nav_skip")}
    </a>
  );

  // Nothing else can be opened before logging in or while a temporary password is in use.
  if (!user || user.mustChangePassword) {
    return (
      <>
        {watch}{skip}
        <header className="bg-teal-deep">
          <div className="mx-auto flex max-w-6xl items-center gap-1 px-4 py-2 sm:px-6"><Brand long={t("brand_long")} />{language}{logout}</div>
        </header>
        <div id="content" tabIndex={-1} className="outline-none">{children}</div>
      </>
    );
  }

  const admin = isActiveAdmin(user);
  const home: NavItem = { href: "/home", label: "nav_home", icon: "home" };
  const members: NavItem = { href: "/admin", label: "nav_members", icon: "members" };
  const calendar: NavItem = { href: "/calendar", label: "nav_calendar", icon: "calendar" };
  const profile: NavItem = { href: "/profile", label: "nav_profile", icon: "profile" };
  const equipment: NavItem = { href: "/equipment", label: "nav_equipment", icon: "equipment" };
  const portfolio: NavItem = { href: "/portfolio", label: "nav_portfolio", icon: "portfolio" };
  const requirements: NavItem = { href: "/requirements", label: "nav_requirements", short: "sec_work", icon: "work" };
  const find: NavItem = { href: "/members", label: "nav_search", short: "tab_find", icon: "find" };
  const work: NavItem[] = unread === null ? [] : [
    requirements,
    { href: "/requirements/posts", label: "req_my_posts", icon: "posts" },
    { href: "/requirements/jobs", label: "req_my_jobs", icon: "jobs" },
    find,
    { href: "/notifications", label: "nav_notifications", icon: "bell", count: unread },
  ];
  const groups: NavGroup[] = [
    ...(admin ? [{ title: "nav_group_admin" as const, items: [
      members, { href: "/admin/lists", label: "nav_lists", icon: "lists" }, { href: "/admin/log", label: "nav_log", icon: "log" },
    ] satisfies NavItem[] }] : []),
    { title: "sec_work", items: [
      ...(admin ? [] : [home]), ...work, calendar,
    ] },
    { title: "nav_group_me", items: [profile, ...(unread === null ? [] : [portfolio]), equipment, { href: "/change-password", label: "nav_password", icon: "password" }] },
  ];
  const tabs = [admin ? members : home, ...(unread === null ? [profile, equipment] : [requirements, find]), calendar];

  return (
    <div className="lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)]">
      {watch}{skip}
      <header className="bg-teal-deep lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:gap-5 lg:overflow-y-auto lg:overscroll-none lg:p-4 [scrollbar-width:none]">
        <div className="flex items-center px-4 py-2 lg:p-0 lg:pl-2">
          <Brand long={t("brand_long")} />
          {unread !== null && <div className="lg:hidden"><BellLink count={unread} /></div>}
          <div className="lg:hidden">{language}</div>
        </div>
        <nav aria-label={t("nav_main")} className="hidden gap-5 lg:grid"><NavGroups groups={groups} /></nav>
        <div className="mt-auto hidden flex-wrap justify-between lg:flex">{language}{logout}</div>
      </header>
      <div id="content" tabIndex={-1} className="min-w-0 pb-24 outline-none lg:pb-8">{children}</div>
      <TabBar tabs={tabs} groups={groups}><div className="border-t border-white/20 pt-3">{logout}</div></TabBar>
    </div>
  );
}

export function Page({ title, intro, narrow, actions, children }: {
  title: string; intro?: string; narrow?: boolean; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-7 sm:px-6 lg:px-10 lg:py-10">
      <div className={`grid gap-6 ${narrow ? "max-w-2xl" : ""}`}>
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div className="grid min-w-0 gap-2">
            <h1>{title}</h1>
            {intro && <p className="max-w-prose text-muted">{intro}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </main>
  );
}

/** Previous and next links under a long list. */
export async function Pager({ page, pages, href }: { page: number; pages: number; href: (page: number) => string }) {
  const t = await getT();
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-between gap-4">
      {page > 1 ? <Link className="btn btn-quiet" href={href(page - 1)}>{t("prev")}</Link> : <span />}
      <span className="tabular-nums">{t("page")} {page} / {pages}</span>
      {page < pages ? <Link className="btn btn-quiet" href={href(page + 1)}>{t("next")}</Link> : <span />}
    </nav>
  );
}

const badge: Record<Status, string> = {
  pending: "bg-marigold text-ink",
  approved: "bg-good-soft text-good",
  rejected: "bg-bad-soft text-bad",
  suspended: "bg-ink text-white",
};

export async function StatusBadge({ status }: { status: Status }) {
  const t = await getT();
  return (
    <span className={`tag whitespace-nowrap ${badge[status]}`}>
      {t(`status_${status}`)}
    </span>
  );
}

export function Avatar({ userId, name, photoAt, size = "size-28 rounded-lg" }: {
  userId: string; name: string; photoAt: Date | null; size?: string;
}) {
  if (!photoAt) {
    const initial = [...new Intl.Segmenter("gu", { granularity: "grapheme" }).segment(name)][0]?.segment;
    return (
      <span aria-hidden className={`${size} grid shrink-0 place-items-center bg-[#cfdfe1] text-3xl font-bold text-teal`}>
        {initial}
      </span>
    );
  }
  return (
    // The photo is already small and needs the session cookie, so the image optimiser cannot fetch it.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/photo/${userId}?v=${photoAt.getTime()}`} alt={name} width={480} height={480}
      className={`${size} shrink-0 object-cover`} />
  );
}
