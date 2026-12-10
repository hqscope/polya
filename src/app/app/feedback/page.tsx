import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import FeedbackForm from "@/components/app/FeedbackForm";

export const metadata = { title: "Send feedback" };

export default async function FeedbackPage() {
  const { user, outage } = await getAuthenticatedAppUser();
  if (outage) {
    throw new Error("auth-outage");
  }
  if (!user) {
    return redirectToLogin();
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[560px] flex-col gap-6 px-5 pt-10 pb-14 sm:px-8">
        <div className="flex flex-col gap-1.5 border-b border-line pb-[18px]">
          <h1 className="text-[21px]">Send feedback</h1>
          <p className="m-0 text-[13px] leading-[1.65] text-ink2">
            Tell us what&apos;s not working or what would help you study. We read
            every message.
          </p>
        </div>

        <FeedbackForm />
      </div>
    </div>
  );
}
