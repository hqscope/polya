"use client";

import Link from "next/link";
import { clearDrafts } from "@/lib/question-draft";
import { AppearancePicker } from "./Appearance";

// Name, email, Send feedback and Sign out. Shown at the foot of the desktop
// sidebar and inside the phone-width menu.
export default function AccountBlock({
  displayName,
  email,
}: {
  displayName: string;
  email: string;
}) {
  return (
    <div className="flex flex-col border-t border-line px-2.5 pt-3">
      <p className="m-0 truncate text-[12.5px] font-semibold">{displayName}</p>
      <p className="m-0 truncate text-[11.5px] text-ink3">{email}</p>
      <AppearancePicker />
      <Link href="/app/feedback" className="tap mt-1 content-center py-1 text-[12px] text-ink3 hover:text-ink">
        Send feedback
      </Link>
      <form action="/auth/signout" method="post" onSubmit={() => clearDrafts()}>
        <button
          type="submit"
          className="tap cursor-pointer py-1 text-[12px] text-ink3 hover:text-ink"
        >
          Sign out
        </button>
      </form>
    </div>
  );
}
