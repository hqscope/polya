import type { loginPageContext } from "@/lib/login-context";

type Guide = NonNullable<ReturnType<typeof loginPageContext>["guide"]>;

const methods = [
  {
    id: "canvas", label: "Canvas",
    steps: [
      "Choose a saved school or connect with your school’s Canvas address and a Canvas access token.",
      "Find your class by name or paste a Canvas course link. Review your selection before adding it.",
    ],
  },
  {
    id: "extension", label: "Extension",
    steps: [
      "On a computer, open your Canvas course with the Scope extension installed.",
      "Choose Study in Polya in Scope’s search bar. Return to Polya to check your library.",
    ],
  },
  {
    id: "website", label: "Website",
    steps: [
      "Copy the public class page that links to your readings or PDF slides.",
      "Paste it under Add a course website. If you already added the Canvas course, pick it to keep the materials together.",
    ],
  },
  {
    id: "files", label: "Files",
    steps: [
      "Choose Upload your own files and name your course. You don’t need Canvas.",
      "Add your PDFs, Word or PowerPoint files, photos of notes or lecture transcripts.",
    ],
  },
] as const;
const stepsStyle = "list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-accent-ink";

export default function CoursePreview({ guide }: { guide: Guide }) {
  if (guide === "handoff" || guide === "picker") {
    return (
      <ol className={stepsStyle}>
        <li>The link gives Polya a school and a course number. Signing in won’t import the course.</li>
        {guide === "handoff" ? (
          <>
            <li>If both match a saved course, choose Chat, Study or Materials. For a new course, choose Find this course.</li>
            <li>Wrong school? Choose Dismiss and open the right course in Canvas.</li>
          </>
        ) : (
          <li>Check the school, find the course in your Canvas list and review your selection before adding it.</li>
        )}
      </ol>
    );
  }

  // A native, preview-only choice outside the sign-in form. Each peer
  // controls its own steps, even before hydration or with scripts blocked.
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2">Preview the steps for each option.</legend>
      <div className="relative grid grid-cols-4 gap-x-1.5">
        {methods.map(({ id, label, steps }) => (
          <div key={id} className="contents">
            <input type="radio" id={"preview-" + id} name="course-preview" value={id}
              aria-controls={"steps-" + id} defaultChecked={id === guide} autoComplete="off" className="peer sr-only" />
            <label htmlFor={"preview-" + id} className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-line px-0.5 text-center text-[12px] wrap-anywhere hover:bg-rail peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:font-semibold peer-checked:text-accent-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
              {label}
            </label>
            <ol id={"steps-" + id} className={stepsStyle + " order-last col-span-4 mt-3 hidden peer-checked:block"}>
              {steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
