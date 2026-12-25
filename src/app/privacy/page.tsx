import type { Metadata } from "next";

import ProsePage from "@/components/marketing/ProsePage";
import { contactEmail, defaultOpenGraph, ownerName } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What Polya stores, who helps run it, how long it keeps your data, and how to remove it.",
  alternates: { canonical: "/privacy" },
  openGraph: { ...defaultOpenGraph, url: "/privacy" },
};

// Written from what the product actually does (audited 2026-10-03: tables,
// events, edge functions, the ChatGPT/Claude connector; photos and feedback
// audited 2026-12-09: chat-images.ts, photos.ts, ocr.ts, delete_course). Have it reviewed
// before treating it as legal advice, and update it alongside any change to
// what Polya collects or stores.
//
// The "don't let them train on it" line depends on the Gemini key being on a
// paid tier (the free tier allows Google to use inputs to improve its
// products). Keep billing on, or change that sentence.
export default function PrivacyPage() {
  return (
    <ProsePage title="Privacy" updated="December 25, 2026">
      <p>
        Polya exists to help you learn from your own course materials. This
        page explains, in plain language, what Polya stores, who helps us run
        it, how long we keep it, and how to remove it.
      </p>

      <h2>Who is responsible for your data</h2>
      <p>
        Polya is owned and operated by {ownerName}, an individual developer
        and the founder of Scope. Polya is not run by a company. {ownerName}{" "}
        decides how the information on this page is used and is responsible
        for it (in privacy-law terms, the data controller). On this page,
        &quot;we&quot; and &quot;us&quot; mean {ownerName}. For any privacy
        question, write to{" "}
        <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.
      </p>

      <h2>What Polya stores</h2>
      <ul>
        <li>
          Your account: your name and email address from the Google account you
          sign in with, or the email address and password for an account set up
          that way.
        </li>
        <li>
          Your Canvas connection: your school&apos;s Canvas address and the
          Canvas access token you provide, stored encrypted. We also keep a
          security log of when the connection was used: the time, your
          school&apos;s address, and the kind of action.
        </li>
        <li>
          The course materials you bring in for the courses you choose
          (readings, slides, pages, assignments and lecture transcripts), plus
          the search index Polya builds from them.
        </li>
        <li>
          The study mode and study note you set for each course, your
          conversations with Polya, the answers you save, and your practice
          checks.
        </li>
        <li>
          Photos you add to a course or attach to a question (see Photos
          below).
        </li>
        <li>
          Feedback you send from the app: what you wrote, the kind of
          feedback you picked, and which app it came from.
        </li>
        <li>
          A record of what you do in Polya, such as connecting or importing a
          course, starting a conversation, asking a question or opening a
          citation. It&apos;s linked to your account and never includes what
          you asked or read. We use it to understand whether Polya is working.
        </li>
        <li>
          A count of visits: a random number your browser generates, plus the
          date and time. It tells us how many people use Polya.
        </li>
        <li>Daily usage counts, so we can apply fair-use limits.</li>
      </ul>

      <h2>How it&apos;s used</h2>
      <p>
        Only to run Polya: importing the courses you pick, tutoring you from
        them, and keeping the service working and fair to everyone. We
        don&apos;t sell your information or your course materials, we
        don&apos;t use them for advertising, and there are no third-party
        analytics or advertising trackers in the product.
      </p>

      <h2>Who helps us run Polya</h2>
      <ul>
        <li>
          Anthropic writes Polya&apos;s tutoring replies. To answer, it receives
          your question, the relevant passages from your course, your recent
          conversation, any lecture notes you add to a question, and any photos
          you attach.
        </li>
        <li>
          Anthropic reads the text in photos and scanned pages in your course
          files. If it can&apos;t, Google reads them instead.
        </li>
        <li>
          Google reads your course files and builds the search index that lets
          Polya find the right passage for each question.
        </li>
        <li>
          Supabase stores Polya&apos;s data and files, and Vercel hosts the
          website.
        </li>
      </ul>
      <p>
        They process this data on our behalf under their terms for business
        customers. We don&apos;t let them use your materials or conversations
        to train their models.
      </p>

      <h2>Using Polya in ChatGPT or Claude</h2>
      <p>
        If you connect Polya to ChatGPT or Claude, that assistant can see the
        names of the courses you&apos;ve added, the study mode for each, and
        passages from your materials when you ask about a course. Polya only
        receives what the assistant sends to look something up, like which
        course and what to search for. It never receives your chat history.
        What you say in ChatGPT or Claude is covered by OpenAI&apos;s or
        Anthropic&apos;s own privacy policy. The connection can only read; it
        can&apos;t change anything in Polya or Canvas. You can disconnect it
        at any time in the assistant&apos;s settings.
      </p>

      <h2>Photos</h2>
      <p>
        You can add photos of notes, handouts or slides to a course, and you
        can attach photos to a question for the tutor or the exam coach.
      </p>
      <ul>
        <li>
          Before a photo is uploaded, your browser makes a smaller copy of it.
          Only that copy is saved, and it leaves out the details a phone stores
          inside a photo, such as where it was taken.
        </li>
        <li>
          Photos are saved privately in your account. Only you can open them in
          Polya.
        </li>
        <li>
          A photo you add to a course is read like any other course file, so
          Polya can find it and cite it when you ask about it.
        </li>
        <li>
          A photo you attach to a question goes to Anthropic with your
          question. Anthropic also writes down what the photo shows, so Polya
          can find related material in your course. For your next couple of
          messages, Polya can look at the photo again so you can ask follow-up
          questions about it.
        </li>
        <li>
          Remove a course and its photos are deleted right away, including the
          photos you attached to questions in that course. If you ask us to
          delete your account, all of your photos are deleted with it.
        </li>
      </ul>

      <h2>Texting Polya</h2>
      <p>
        If you text Polya, your first text gets a link that connects your phone
        to your Polya account. After that, Polya also stores:
      </p>
      <ul>
        <li>The phone number or Apple ID you text from, linked to your account.</li>
        <li>
          Your texting settings: whether Polya may text you first, your quiet
          hours, and your time zone.
        </li>
        <li>
          Short notes Polya keeps so it can pick up where you left off, like a
          goal or how you like help. Ask Polya what it remembers, or ask it to
          forget something, at any time.
        </li>
        <li>
          Assignment plans you make with Polya, the assignments you tell it are
          done, and a record of which reminders it has already sent you.
        </li>
        <li>
          If you connect Gradescope, your Gradescope sign-in, stored encrypted,
          so Polya can see what&apos;s submitted and graded.
        </li>
      </ul>
      <p>
        Photon delivers texts between your phone and Polya, including any
        photos you send. Anthropic reads those photos and writes Polya&apos;s
        replies, the same way it does on the website. Text
        &quot;stop&quot; and Polya stops texting you first. Ask it to
        disconnect your number and the link to your account is removed.
      </p>

      <h2>Your Canvas access token</h2>
      <p>
        It&apos;s never shown in the app after you enter it, and it&apos;s
        used only to read the courses you choose to connect. Nothing is ever
        posted back to Canvas. Email us at any time to remove it. Removing it
        from Polya doesn&apos;t switch it off in Canvas; you can do that yourself
        in Canvas under Account, then Settings, then Approved Integrations.
      </p>

      <h2>Your course materials</h2>
      <p>
        They remain yours and their authors&apos;. Polya uses them only to
        help you study: answering your questions with citations back to the
        exact page, slide, or lecture moment.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your data while your account is open. Nothing is deleted on a
        timer, so your courses are there when you come back.
      </p>
      <ul>
        <li>
          Remove a course from your library and its materials, files, photos,
          search index, conversations, saved answers and study mode are deleted
          right away.
        </li>
        <li>
          Ask us to delete your account and we&apos;ll delete it, along with
          everything above, within 30 days. Your Polya account is the same
          account you use for other Scope apps, such as Lectra and the Scope
          browser extension, so deleting it removes your data there too.
        </li>
      </ul>
      <p>
        Short-lived copies held by the services that help run Polya, and copies
        in our backups, are removed on those services&apos; and our backups&apos;
        own schedules rather than the moment you ask.
      </p>

      <h2>Removing your data</h2>
      <p>
        You can remove any course yourself from your course list. To remove
        your Canvas connection or your whole account, email{" "}
        <a href={`mailto:${contactEmail}`}>{contactEmail}</a> from the address
        you sign in with.
      </p>

      <h2>Age</h2>
      <p>Polya is made for college students and isn&apos;t meant for children under 13.</p>

      <h2>Changes</h2>
      <p>
        If this policy changes, we&apos;ll update this page and the date at
        the top.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about any of this? Write to{" "}
        <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.
      </p>
    </ProsePage>
  );
}
