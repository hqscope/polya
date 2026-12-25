"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { isCoursePath, type NavCourse } from "@/lib/app-nav";

function NavItem({
  href,
  active,
  waits = false,
  children,
}: {
  href: string;
  active: boolean;
  /** Fetch the page ahead only once the student points at it: the list can hold every course they have. */
  waits?: boolean;
  children: React.ReactNode;
}) {
  const [near, setNear] = useState(!waits);
  return (
    <Link
      href={href}
      prefetch={near ? null : false}
      onMouseEnter={() => setNear(true)}
      onFocus={() => setNear(true)}
      aria-current={active ? "page" : undefined}
      className={`tap shrink-0 content-center truncate rounded-md border px-2.5 py-1.5 text-[13px] leading-[1.45] font-medium ${
        active
          ? "border-line bg-surface text-ink shadow-card"
          : "border-transparent text-ink2 hover:bg-line-soft hover:text-ink"
      }`}
    >
      {children}
    </Link>
  );
}

export default function SidebarNav({ courses }: { courses: NavCourse[] }) {
  const pathname = usePathname();

  return (
    <>
      <nav aria-label="Main" className="mt-[18px] flex flex-col gap-px">
        <NavItem href="/app" active={pathname === "/app"}>
          My courses
        </NavItem>
        <NavItem href="/app/connect" active={pathname.startsWith("/app/connect")}>
          Add a course
        </NavItem>
      </nav>

      {courses.length > 0 ? (
        <>
          <p className="mt-5 mb-1 px-2.5 text-[10.5px] font-[650] uppercase tracking-[0.09em] text-ink3">
            Courses
          </p>
          <nav aria-label="Courses" className="flex min-h-18 flex-1 flex-col gap-px overflow-y-auto">
            {courses.map((course) => (
              <NavItem
                key={course.id}
                href={`/app/courses/${course.id}`}
                active={isCoursePath(pathname, course.id)}
                waits
              >
                <span className="flex">
                  {course.code ? <>
                    <span className="max-w-[60%] shrink-0 truncate">{course.code}</span>
                    <span className="whitespace-pre"> · </span>
                  </> : null}
                  {/* On its own, so a right-to-left name is cut at its end, not its start. */}
                  <span dir="auto" className="truncate">{course.name}</span>
                </span>
              </NavItem>
            ))}
          </nav>
        </>
      ) : null}
    </>
  );
}
