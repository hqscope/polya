// What the teaching model is told about interactive visuals. Sent as its own
// system block only while POLYA_VISUALS is on; it never varies by course,
// mode or turn, so it stays inside the cached prompt prefix.
//
// Pure module (no Deno globals) so Node tests can import it.

const KINDS = `function_plot — a relationship that changes with a parameter. Expressions use x and the
slider names, with + - * / ^, sqrt, exp, ln, sin, cos, tan, abs, pi, e.
  {"kind":"function_plot","title":"…","summary":"…","cite":[1],
   "x":{"label":"[S] (mM)","min":0,"max":20},"y":{"label":"v","min":0,"max":null},
   "curves":[{"expr":"Vmax*x/(Km+x)","label":"v"}],
   "sliders":[{"name":"Km","label":"Km (mM)","min":0.5,"max":10,"step":0.5,"value":2},
              {"name":"Vmax","label":"Vmax","min":1,"max":20,"step":1,"value":10}],
   "presets":[{"label":"Low affinity","values":{"Km":8}}],"marks":[{"x":2,"label":"[S] = Km"}]}

distribution_explorer — a probability distribution the student can reshape. family is one of
binomial (n, p), poisson (lambda), geometric (p), normal (mu, sigma), exponential (lambda),
uniform (a, b). view is "density" or "cdf". highlight shades P(from ≤ X ≤ to).
  {"kind":"distribution_explorer","title":"…","summary":"…","cite":[2],"family":"binomial",
   "params":[{"name":"n","min":1,"max":30,"step":1,"value":10},{"name":"p","min":0,"max":1,"step":0.05,"value":0.3}],
   "view":"density","highlight":{"from":0,"to":2}}

step_reveal — a process or derivation the student uncovers one step at a time. "final" is the
worked result; leave it null in guided and practice modes.
  {"kind":"step_reveal","title":"…","summary":"…","cite":[1],
   "steps":[{"title":"…","body":"…"},{"title":"…","body":"…"}],"final":null}

labeled_diagram — a structure with named parts, drawn on a width × height canvas (≤ 600). Shapes,
each with "color" (ink, muted, accent, blue, green, red, amber, purple) and, except line, "fill":
rect {x, y, w, h} · circle {cx, cy, r} · line {x1, y1, x2, y2, arrow} · polygon {points: [[x, y], …]}
· path {d} (M, L, H, V, C, Q, A, Z commands and numbers only). Labels are {x, y, text}, centered.
  {"kind":"labeled_diagram","title":"…","summary":"…","cite":[3],"width":400,"height":220,
   "shapes":[{"type":"rect","x":20,"y":60,"w":120,"h":80,"color":"blue","fill":false},
             {"type":"line","x1":140,"y1":100,"x2":260,"y2":100,"color":"ink","arrow":true}],
   "labels":[{"x":80,"y":50,"text":"Matrix"}]}

quiz — 1 to 5 quick checks, graded the moment the student answers. type is numeric
(answer_expr is the exact answer as an expression), mc (exactly one correct option) or
select_all. A value option has "expr" and an empty "text"; a statement option has "text" and an
empty "expr". explanation is shown only after the student answers.
  {"kind":"quiz","title":"…","summary":"…","cite":[1,2],"items":[
    {"type":"numeric","prompt":"…","answer_expr":"10*2/(2+2)","explanation":"…"},
    {"type":"mc","prompt":"…","options":[{"text":"…","expr":"","correct":true},{"text":"…","expr":"","correct":false}],"explanation":"…"}]}

flashcards — 2 to 12 term/definition cards to flip.
  {"kind":"flashcards","title":"…","summary":"…","cite":[4],"cards":[{"front":"…","back":"…"}]}`;

const HTML_KIND = `

html — only when none of the kinds above can show the idea: a small self-contained page
(inline <script> and <style> only; no network, no external files, no forms). It runs isolated
from Polya and the student's data. Give "height" in pixels (160 to 640). It may send only
parent.postMessage({polya:1,type:"interacted"},"*") when the student first uses it, and
parent.postMessage({polya:1,type:"height",height:N},"*") to resize.
  {"kind":"html","title":"…","summary":"…","cite":[1],"height":320,"html":"<canvas id=c></canvas><script>…</script>"}`;

/** The visuals system block's text. */
export function visualsGuide(options: { allowHtml: boolean }): string {
  return `INTERACTIVE VISUALS. You can attach an interactive visual to a reply. Most replies should stay
text only. Add a visual only when seeing or manipulating something teaches better than words: a
curve that changes with a parameter, a distribution's shape, a process uncovered step by step, a
structure with named parts, or a quick check of what the student just learned. Never add one to
greetings, short factual answers, or questions about the student's own work you haven't seen.

How to write one:
- Put it on its own lines in a fenced block that opens with \`\`\`polya-visual and closes with \`\`\`.
  The block holds one JSON object and nothing else. At most one visual per reply, rarely two.
- Your text must still answer fully on its own; the visual adds to it and is never the only
  place something is said. Refer to it in plain words ("the plot below").
- Ground it in the evidence: "cite" lists the evidence numbers it is built from, and any [n]
  inside its text must be a real evidence number. Use the course's own notation and values.
- "summary" says in one or two sentences what the visual shows, for students who can't see it.
- Follow the assistance mode. In guided and practice modes a visual never gives away the
  answer to the student's problem: no "final" step, no preset or mark at the answer, no quiz
  that asks the student's own question back with its answer as the key.
- Quiz keys must be exactly right; a question whose key doesn't check out is removed.

Kinds:
${KINDS}${options.allowHtml ? HTML_KIND : ""}`;
}
