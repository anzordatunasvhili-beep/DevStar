import { defaultStyles, type DocStyles } from './model'

/* Ready-made documents: a sketch for the start screen, the text, and the look. */

export interface DocTemplate {
  id: string
  name: string
  rows: (number | 'head' | 'gap' | 'title')[]
  html(): string
  styles?(): DocStyles
}

const today = (): string => new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })

function themed(font: string, accent: string, o: { headFont?: string; body?: number } = {}): DocStyles {
  const s = defaultStyles()
  s.body.font = font
  if (o.body) s.body.size = o.body
  for (const k of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const) s[k].font = o.headFont ?? font
  s.h1.color = accent
  s.h2.color = accent
  return s
}

export const DOC_TEMPLATES: DocTemplate[] = [
  { id: 'blank', name: 'Blank document', rows: [], html: () => '<p></p>' },
  {
    id: 'letter',
    name: 'Letter',
    rows: [40, 50, 36, 'gap', 30, 'gap', 92, 92, 70, 'gap', 92, 60, 'gap', 30, 36],
    html: () => `<p style="text-align: right"><strong>Your name</strong><br>Street and number<br>City, postcode<br>you@example.com</p>
<p>${today()}</p>
<p><strong>Recipient's name</strong><br>Company<br>Street and number<br>City, postcode</p>
<p><strong>Subject: What this letter is about</strong></p>
<p>Dear Ms. Smith,</p>
<p>Begin with why you are writing. Keep the first paragraph short: one or two sentences that tell the reader what this letter is about and what you would like to happen.</p>
<p>Use the next paragraphs for the details: what happened, what you have done so far, and anything the reader needs to know to help. Put each idea in a paragraph of its own.</p>
<p>End by saying what happens next, and thank the reader for their time.</p>
<p>Yours sincerely,</p>
<p><br><br>Your name</p>`,
    styles: () => themed('Calibri', '#1f1f1f')
  },
  {
    id: 'resume',
    name: 'Résumé',
    rows: ['title', 50, 'gap', 'head', 92, 80, 'gap', 'head', 60, 90, 84, 'gap', 'head', 70, 60],
    html: () => `<h1>Your Name</h1>
<p>City, Country · +1 555 0100 · you@example.com · linkedin.com/in/yourname</p>
<h2>Profile</h2>
<p>Two or three sentences about who you are, what you are good at, and the kind of work you are looking for.</p>
<h2>Experience</h2>
<h3>Job title — Company</h3>
<p><em>Month Year – Present · City</em></p>
<ul><li><p>What you achieved, with a number where you can: cut costs by 20%, grew sales to $1M.</p></li><li><p>A project you led and what came of it.</p></li><li><p>A skill you used every day.</p></li></ul>
<h3>Job title — Company</h3>
<p><em>Month Year – Month Year · City</em></p>
<ul><li><p>Your main responsibility and the result.</p></li><li><p>Something you improved.</p></li></ul>
<h2>Education</h2>
<h3>Degree — University</h3>
<p><em>Year – Year</em></p>
<h2>Skills</h2>
<ul><li><p>Skill · Skill · Skill</p></li><li><p>Languages: English (fluent), Spanish (good)</p></li></ul>`,
    styles: () => {
      const s = themed('Segoe UI', '#1d57d1', { body: 10.5 })
      s.h1.size = 26
      s.h1.after = 2
      s.h2.size = 13
      s.h2.before = 16
      s.h2.after = 4
      s.h3.size = 11
      s.h3.before = 10
      s.h3.after = 0
      return s
    }
  },
  {
    id: 'report',
    name: 'Report',
    rows: ['title', 40, 'gap', 'head', 92, 92, 80, 'gap', 'head', 92, 70, 'gap', 'head', 60, 60, 60],
    html: () => `<h1>Report title</h1>
<p><em>Prepared by Your Name · ${today()}</em></p>
<h2>Summary</h2>
<p>The main findings in a few sentences, for readers who will read only this part. Say what you looked at, what you found, and what you recommend.</p>
<h2>Background</h2>
<p>Why this report was written, and what was known before. Explain the question it answers.</p>
<h2>Findings</h2>
<ol><li><p>The first finding, with the evidence for it.</p></li><li><p>The second finding.</p></li><li><p>The third finding.</p></li></ol>
<table><tbody><tr><th><p>Measure</p></th><th><p>Before</p></th><th><p>After</p></th><th><p>Change</p></th></tr><tr><td><p>Orders</p></td><td><p>1,200</p></td><td><p>1,450</p></td><td><p>+21%</p></td></tr><tr><td><p>Returns</p></td><td><p>84</p></td><td><p>61</p></td><td><p>−27%</p></td></tr><tr><td><p>Average delivery</p></td><td><p>4.1 days</p></td><td><p>2.9 days</p></td><td><p>−1.2 days</p></td></tr></tbody></table>
<h2>Recommendations</h2>
<ul><li><p>What should be done first.</p></li><li><p>What should follow.</p></li><li><p>What to measure to know it worked.</p></li></ul>`,
    styles: () => themed('Cambria', '#163a6b', { headFont: 'Calibri' })
  },
  {
    id: 'meeting',
    name: 'Meeting notes',
    rows: ['title', 'gap', 50, 50, 50, 'gap', 'head', 70, 60, 'gap', 'head', 92, 'gap', 'head', 50, 50],
    html: () => `<h1>Meeting notes</h1>
<table><tbody><tr><th><p>Date</p></th><td><p>${today()}</p></td></tr><tr><th><p>Attendees</p></th><td><p>Names</p></td></tr><tr><th><p>Location</p></th><td><p>Room or link</p></td></tr></tbody></table>
<h2>Agenda</h2>
<ol><li><p>First topic</p></li><li><p>Second topic</p></li><li><p>Any other business</p></li></ol>
<h2>Notes</h2>
<p>What was said, topic by topic.</p>
<h2>Decisions</h2>
<ul><li><p>What was agreed.</p></li></ul>
<h2>Action items</h2>
<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Task — owner — due date</p></li><li data-type="taskItem" data-checked="false"><p>Task — owner — due date</p></li></ul>`,
    styles: () => themed('Calibri', '#0f6b4a')
  },
  {
    id: 'proposal',
    name: 'Project proposal',
    rows: ['title', 40, 'gap', 'head', 92, 80, 'gap', 'head', 60, 60, 'gap', 'head', 'head', 70, 70],
    html: () => `<h1>Project name</h1>
<p><em>Proposal · ${today()}</em></p>
<h2>Overview</h2>
<p>What the project is, who it is for, and why it matters now.</p>
<h2>Goals</h2>
<ul><li><p>A goal you can measure.</p></li><li><p>Another goal.</p></li></ul>
<h2>Timeline</h2>
<table><tbody><tr><th><p>Phase</p></th><th><p>Dates</p></th><th><p>Result</p></th></tr><tr><td><p>Discovery</p></td><td><p>Weeks 1–2</p></td><td><p>Requirements</p></td></tr><tr><td><p>Build</p></td><td><p>Weeks 3–8</p></td><td><p>First version</p></td></tr><tr><td><p>Launch</p></td><td><p>Week 9</p></td><td><p>Release</p></td></tr></tbody></table>
<h2>Budget</h2>
<p>What it will cost, and what the money pays for.</p>
<h2>Risks</h2>
<ul><li><p>What could go wrong, and how it will be handled.</p></li></ul>`,
    styles: () => themed('Segoe UI', '#7a2bb5')
  }
]
