import Logo from "@/components/Logo";
import SidebarNav from "@/components/app/SidebarNav";
import ImportsIndicator from "@/components/app/ImportsIndicator";
import ActivityReporter from "@/components/app/ActivityReporter";
import AccountBlock from "@/components/app/AccountBlock";
import { AppAppearance } from "@/components/app/Appearance";
import type { NavCourse } from "@/lib/app-nav";
import type { Appearance } from "@/lib/appearance";
import MobileNav from "@/components/app/MobileNav";
import { CourseSwitchButton, CourseSwitcher } from "@/components/app/CourseSwitcher";

// The signed-in frame: sidebar from `md` up, a compact top bar below it, and
// the page card. Auth and data loading stay in `app/app/layout.tsx`.
export default function AppShell({
  appearance,
  displayName,
  email,
  courses,
  children,
}: {
  appearance: Appearance;
  displayName: string;
  email: string;
  courses: NavCourse[];
  children: React.ReactNode;
}) {
  return (
    <AppAppearance initial={appearance}>
      <a href="#content" className="button-primary sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2">
        Skip to content
      </a>
      <ActivityReporter />
      <CourseSwitcher courses={courses}>
        <MobileNav courses={courses} displayName={displayName} email={email} />

        <aside aria-label="Sidebar" className="hidden w-[216px] shrink-0 flex-col overflow-y-auto px-3 pt-4 pb-3.5 md:flex print:hidden">
          <Logo href="/app" className="px-2.5 py-0.5" />
          <CourseSwitchButton />
          <SidebarNav courses={courses} />

          <div className="mt-auto flex flex-col gap-3 pt-3">
            <ImportsIndicator />
            <AccountBlock displayName={displayName} email={email} />
          </div>
        </aside>
      </CourseSwitcher>

      <main id="content" tabIndex={-1} className="min-h-0 min-w-0 flex-1 px-2 pb-2 outline-none md:p-2 md:pl-0 print:p-0">
        <div className="flex h-full flex-col overflow-hidden rounded-[10px] border border-line bg-surface shadow-card print:block print:h-auto print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
          {children}
        </div>
      </main>
    </AppAppearance>
  );
}
