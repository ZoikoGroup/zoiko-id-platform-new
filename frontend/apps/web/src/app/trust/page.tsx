import type { Metadata } from "next";

export const metadata: Metadata = { title: "Trust Center", description: "What Zoiko iD says publicly about security, privacy and reliability." };

export default function Page() {
  return (
    <article className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Trust Center</h1>
        <p className="text-ink-muted">What Zoiko iD says publicly about security, privacy and reliability.</p>
      </div>
      <section aria-labelledby="more" className="space-y-2">
        <h2 id="more" className="text-xl font-semibold text-ink">Where to look next</h2>
        <ul className="list-disc pl-5 text-ink">
          <li><a className="text-brand-700 underline" href="/trust/certifications">Assessments and reports</a>, with their exact scope.</li>
          <li><a className="text-brand-700 underline" href="/trust/privacy">Privacy, subprocessors and retention</a>, by market.</li>
          <li><a className="text-brand-700 underline" href="/trust/status">Service status</a> and how availability is measured.</li>
          <li><a className="text-brand-700 underline" href="/trust/security">Report a vulnerability</a>.</li>
        </ul>
      </section>
    </article>
  );
}
