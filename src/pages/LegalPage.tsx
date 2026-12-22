import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

function LegalLayout({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-background px-6 py-12 text-foreground">
      <article className="mx-auto max-w-2xl space-y-6">
        <p className="text-sm text-muted-foreground">
          <Link to="/signup" className="text-primary hover:underline">Back to sign up</Link>
        </p>
        <header className="space-y-2">
          <h1 className="text-3xl font-bold">{title}</h1>
          <p className="text-sm text-muted-foreground">EasyBizInvoice · {updated}</p>
        </header>
        <div className="space-y-4 text-sm leading-6 text-muted-foreground">{children}</div>
      </article>
    </main>
  );
}

export function TermsPage() {
  return (
    <LegalLayout title="Terms of Service" updated="4 November 2026">
      <p>EasyBizInvoice is a tool for creating invoices and keeping business records. You are responsible for the information you enter and for your own tax filings, including GST.</p>
      <p>You keep ownership of the customers, invoices, and other business records you add. You give EasyBizInvoice permission to store and display that information so the service can work.</p>
      <p>Use an account only for a business you are allowed to represent. Do not use the service to break the law or to interfere with other people&apos;s accounts.</p>
      <p>The service is provided as available. We may change these terms; this page shows the current version. If you keep using EasyBizInvoice after a change, you accept the updated terms.</p>
    </LegalLayout>
  );
}

export const SUPPORT_EMAIL = 'jeevan90wijerathna@gmail.com';

function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy" updated="December 22, 2026">
      <LegalSection title="What we collect">
        <p>We collect the name, email address, and password you use to create an account, plus the business profile, customers, invoices, and other records you choose to enter.</p>
        <p>If you sign in with Google or Apple instead of a password, we receive your name, your email address, and an account identifier from that provider. With Sign in with Apple you can hide your email; we then receive an Apple private relay address that forwards to you. We do not receive your Google or Apple password.</p>
      </LegalSection>
      <LegalSection title="How we use it">
        <p>We use that information to sign you in, show your business records, and keep the service working. Your password is stored as a hash. Sign-in uses a session cookie or, in the mobile app, a session token stored in the device&apos;s secure storage.</p>
        <p>We do not sell your information. We share it only with the service providers below, when you ask us to (such as when you send an invoice), or when the law requires it.</p>
      </LegalSection>
      <LegalSection title="Service providers we use">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-foreground">AI processing: Microsoft Azure.</strong> The AI Assistant and receipt and document scanning are optional. Nothing is sent until you agree in the app. When you use the AI Assistant, what you type and the customer, item, and invoice details it looks up are sent to Azure AI Foundry. When you scan a receipt or import a document, the image or file, the details printed on it, and your business name and GST number are sent to Azure Document Intelligence and Azure AI Foundry. Microsoft processes this data to return results to us and does not use it to train its models. Assistant chats are deleted after 90 days.
          </li>
          <li>
            <strong className="text-foreground">Crash and error monitoring: Sentry.</strong> When the website, app, or server has an error, we send a report to Sentry (Functional Software, Inc.) so we can fix it. Reports include technical details such as the error, the screen or request, the device and app version, and your account ID (not your name or email). We remove email addresses, passwords, tokens, request bodies, and document contents from reports before they are sent.
          </li>
          <li>
            <strong className="text-foreground">Invoice payments: Stripe.</strong> If you turn on online payments, invoices you send include a Stripe payment link. Your customer pays on a page hosted by Stripe, Inc., which collects and processes their card details under Stripe&apos;s own privacy policy. We receive the payment status and amount, not full card numbers.
          </li>
          <li>
            <strong className="text-foreground">Sign-in providers: Google and Apple.</strong> If you choose Sign in with Google or Sign in with Apple, that provider confirms who you are and shares the details described above. Their use of your data is covered by the Google Privacy Policy and the Apple Privacy Policy.
          </li>
          <li>
            <strong className="text-foreground">Hosting and email.</strong> Our servers and database run on Cloudflare. Invoice and account emails are delivered by our email provider, Resend.
          </li>
        </ul>
      </LegalSection>
      <LegalSection title="Your choices">
        <p>You can update your business details in Settings. The same account works on the EasyBizInvoice website and the mobile app. You can decline AI features and still use the rest of the service.</p>
      </LegalSection>
      <LegalSection title="Deleting your account">
        <p>You can permanently delete your account in Settings on the website, or in the mobile app under More &rarr; Delete account. If you signed in with Google or Apple and never set a password, you confirm by typing DELETE. We delete your identity, sessions, company records, files, public share links, and recurring schedules for companies you own alone. In shared companies with another owner, we remove only your membership. We retain only a non-identifying deletion tombstone containing a one-way account hash and the deletion time. This tombstone is retained indefinitely so deletion retries stay safe.</p>
        <p>Export your records before deletion. New Zealand businesses may be required by Inland Revenue to keep tax records for 7 years. EasyBizInvoice does not retain deleted records on your behalf.</p>
      </LegalSection>
      <LegalSection title="Contact">
        <p>Questions about privacy? Email <a href={`mailto:${SUPPORT_EMAIL}`} className="text-primary hover:underline">{SUPPORT_EMAIL}</a> or visit our <Link to="/support" className="text-primary hover:underline">Support page</Link>.</p>
      </LegalSection>
    </LegalLayout>
  );
}

const SUPPORT_FAQ: Array<{ question: string; answer: ReactNode }> = [
  {
    question: 'How do I get started?',
    answer: <p>Create an account on the website or in the EasyBizInvoice app with your email, Google, or Apple. Add your business details and GST number in Settings, add a customer, then create your first invoice. The same account works on the web and on your phone.</p>,
  },
  {
    question: 'How do the AI features work, and what is shared?',
    answer: <p>The AI Assistant and receipt and document scanning are optional. The first time you use one, the app explains what will be sent and asks for your consent. Nothing is sent until you agree. AI processing is done by Microsoft Azure (Azure AI Foundry and Azure Document Intelligence). AI suggestions are drafts: check them before you save. You can always enter details yourself.</p>,
  },
  {
    question: 'How do invoices and Stripe payment links work?',
    answer: <p>When online payments are turned on for your business, invoices you send include a secure Stripe payment link. Your customer pays on Stripe&apos;s page, and the invoice is marked paid when Stripe confirms the payment. You can also share an invoice link or PDF without online payment.</p>,
  },
  {
    question: 'How is my data protected?',
    answer: <p>Your records are private to your company and stored on our servers. We do not sell your data. Read the <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link> for the full list of service providers we use.</p>,
  },
];

export function SupportPage() {
  return (
    <LegalLayout title="Support" updated="December 22, 2026">
      <LegalSection title="Contact us">
        <p>Need help with EasyBizInvoice? Email <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-primary hover:underline">{SUPPORT_EMAIL}</a>. We usually reply within two business days. Please include the email address on your account and, for the app, your device and app version.</p>
      </LegalSection>
      <LegalSection title="Frequently asked questions">
        <div className="space-y-4">
          {SUPPORT_FAQ.map((item) => (
            <div key={item.question} className="space-y-1">
              <h3 className="font-medium text-foreground">{item.question}</h3>
              {item.answer}
            </div>
          ))}
        </div>
      </LegalSection>
      <LegalSection title="Delete your account">
        <p>You can delete your account and data at any time, right in the app:</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>In the EasyBizInvoice app, open <strong className="text-foreground">More</strong>.</li>
          <li>Tap <strong className="text-foreground">Delete account</strong>.</li>
          <li>If your account has a password, enter it. If you signed in only with Google or Apple, no password is needed.</li>
          <li>Type <strong className="text-foreground">DELETE</strong> to confirm, then tap <strong className="text-foreground">Delete account</strong>.</li>
        </ol>
        <p>On the website, go to Settings and use Delete account. Deletion is permanent. Export any records you need to keep first.</p>
      </LegalSection>
      <LegalSection title="Policies">
        <p>
          <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>
          {' · '}
          <Link to="/terms" className="text-primary hover:underline">Terms of Service</Link>
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
