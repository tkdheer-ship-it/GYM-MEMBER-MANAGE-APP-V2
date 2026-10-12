import React from 'react';
import { PublicLegalLayout } from '../components/PublicLegalLayout';
import { FileCheck, UserCheck, AlertOctagon, RefreshCw, Scale, Mail, AlertTriangle } from 'lucide-react';

export const Terms: React.FC = () => {
  return (
    <PublicLegalLayout
      title="Terms of Service"
      subtitle="Standard terms and conditions governing the use of the Iron Paradise gym management platform and its integrated communications."
      lastUpdated="September 2026"
    >
      {/* Review Banner */}
      <div className="p-4 border border-gold/40 bg-gold/5 rounded flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-gold shrink-0 mt-0.5" />
        <div className="text-xs font-mono space-y-1">
          <p className="font-bold uppercase tracking-wider text-forest">
            Flagged for Legal & Business Review:
          </p>
          <p className="text-grid">
            Missing Business & Legal Details: This agreement sets out terms between the platform operator and Gym Administrators. The business owner must review and confirm the official corporate entity name, registered office address in India, designated dispute resolution forum/governing law, and liability cap before commercial execution.
          </p>
        </div>
      </div>

      {/* 1. Acceptance & Service Scope */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <FileCheck className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">1. Acceptance of Terms & Service Scope</h2>
        </div>
        <p>
          By creating an account, accessing, or using the <strong>Iron Paradise</strong> application ("Service"), you ("Gym Administrator", "Gym Owner", or "User") agree to be bound by these Terms of Service ("Terms"). If you do not agree to these Terms, you must not access or use the Service.
        </p>
        <p>
          Iron Paradise provides administrative software for gym operations, enabling users to maintain gym member directories, log subscription payments (supporting <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Cash</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">UPI</code>, and <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Card</code>), track payment statuses and pending dues, generate digital receipts, and trigger controlled transactional test notifications via integrated messaging channels.
        </p>
      </section>

      {/* 2. Gym Administrator Responsibilities */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <UserCheck className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">2. Gym Administrator Responsibilities</h2>
        </div>
        <div className="space-y-3 text-sm text-grid">
          <p>
            As a Gym Administrator operating an account on Iron Paradise, you agree and warrant that:
          </p>
          <ul className="list-disc list-inside space-y-2 pl-2">
            <li>
              <strong>Member Consent & Opt-In:</strong> Prior to entering any Member's name and telephone number into the Service, you have obtained express prior opt-in consent from the Member to store their records and to receive transactional operational communications and receipts at that number.
            </li>
            <li>
              <strong>Account Confidentiality:</strong> You are responsible for safeguarding your administrative login credentials (email and password) and for all activities that take place under your gym administrator account.
            </li>
            <li>
              <strong>Accuracy of Records:</strong> You are solely responsible for ensuring that all member subscription dates, payment amounts, and recipient contact information entered into the platform are accurate, lawful, and up to date.
            </li>
            <li>
              <strong>Compliance with Local Laws:</strong> You will comply with all applicable local telecommunications, data protection, and consumer regulations, including any rules governing commercial communications.
            </li>
          </ul>
        </div>
      </section>

      {/* 3. Acceptable Use Policy */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <AlertOctagon className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">3. Acceptable Use Policy & Messaging Guidelines</h2>
        </div>
        <p className="text-sm text-grid">
          You agree not to misuse the Service or assist any other party in doing so. You expressly agree that you will NOT:
        </p>
        <ul className="list-disc list-inside space-y-1.5 text-sm text-grid pl-2">
          <li>Send unsolicited marketing, spam, or promotional campaigns to phone numbers without documented opt-in consent.</li>
          <li>Violate or encourage violations of the <strong>Meta WhatsApp Business Terms of Service</strong> or Meta Messaging Policies.</li>
          <li>Transmit any content that is abusive, defamatory, harassing, deceptive, fraudulent, or harmful.</li>
          <li>Attempt to reverse-engineer, decompile, crawl, or tamper with the platform's API endpoints or security mechanisms.</li>
          <li>Attempt to access data belonging to other gyms, manipulate cross-tenant data, or forge authentication tokens.</li>
        </ul>
      </section>

      {/* 4. WhatsApp Cloud API & Third-Party Dependencies */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <RefreshCw className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">4. WhatsApp Messaging & Third-Party Dependencies</h2>
        </div>
        <p className="text-sm text-grid">
          Iron Paradise incorporates the official <strong>Meta WhatsApp Cloud API</strong> for operational messaging. You acknowledge and agree that:
        </p>
        <ul className="list-disc list-inside space-y-2 text-sm text-grid pl-2">
          <li>
            <strong>Current Operational Status:</strong> Controlled real test sending is supported and functional for individual verified recipients under direct administrator action using pre-approved templates (such as <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">hello_world</code>). Automated external reminders, background cron-based scheduling, and broadcast delivery campaigns are <strong>not yet connected</strong> or supported in production.
          </li>
          <li>
            <strong>Delivery Disclaimer:</strong> Message delivery is dependent upon external telecommunication networks, Meta Graph API uptime, recipient carrier coverage, and the active connection state of the recipient's device. Iron Paradise does not guarantee instantaneous delivery or 100% deliverability for any third-party message.
          </li>
          <li>
            <strong>Template Compliance:</strong> Meta strictly enforces pre-approved message templates for business-initiated conversations. You agree not to attempt to alter or bypass template variable guidelines.
          </li>
          <li>
            <strong>Delivery Logs:</strong> Our system records acceptance status (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">SENT</code>) and updates status upon receipt of Meta webhooks (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">DELIVERED</code>). Failure to receive a delivery receipt from Meta does not constitute a platform malfunction or breach by Iron Paradise.
          </li>
        </ul>
      </section>

      {/* 5. Limitation of Liability */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Scale className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">5. Warranty Disclaimer & Limitation of Liability</h2>
        </div>
        <p className="text-sm text-grid uppercase font-mono tracking-wide text-forest/90">
          The Service is provided on an "AS IS" and "AS AVAILABLE" basis without warranties of any kind, whether express, implied, statutory, or otherwise.
        </p>
        <p className="text-sm text-grid">
          To the maximum extent permitted by applicable law, Iron Paradise and its operators shall not be liable for any indirect, incidental, consequential, special, or punitive damages, including loss of profits, loss of gym revenue, loss of business reputation, or loss of member records, arising from or related to the use of or inability to use the Service or delayed message dispatches.
        </p>
      </section>

      {/* 6. Account Suspension & Termination */}
      <section className="space-y-3">
        <h2 className="text-2xl font-display font-bold text-forest">6. Account Termination & Cancellation</h2>
        <p className="text-sm text-grid">
          Gym Administrators may request termination of their account by contacting administrative support. We reserve the right to suspend or terminate accounts if an account violates our Acceptable Use Policy, engages in unauthorized messaging, or poses a security risk to the platform.
        </p>
      </section>

      {/* 7. Governing Law & Review Notice */}
      <section className="space-y-3 border-t border-hairline pt-6">
        <div className="flex items-center gap-2">
          <Mail className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">7. Contact & Governing Law</h2>
        </div>
        <p className="text-sm text-grid">
          For questions or notices regarding these Terms, please contact:
        </p>
        <div className="border border-hairline p-4 bg-paper/50 rounded font-mono text-xs space-y-1.5 text-forest">
          <p><strong>Iron Paradise Administrative Desk</strong></p>
          <p>Verified Administrative Contact: <a href="mailto:tkdheer@gmail.com" className="underline text-forest hover:opacity-80">tkdheer@gmail.com</a></p>
          <div className="text-grid text-[11px] pt-2 border-t border-hairline/60 mt-2 space-y-1">
            <p className="text-forest font-bold">[LEGAL REVIEW REQUIRED — MISSING BUSINESS & JURISDICTION DETAILS]:</p>
            <p>• Formal Registered Entity Name: [To be confirmed by business owner]</p>
            <p>• Governing Law: [To be confirmed — e.g. Laws of India]</p>
            <p>• Exclusive Jurisdiction / Dispute Resolution Forum: [To be confirmed — e.g. Courts of New Delhi, India]</p>
            <p>• Maximum Liability Cap: [To be confirmed — e.g. Fees paid in the preceding 3 months]</p>
          </div>
        </div>
      </section>
    </PublicLegalLayout>
  );
};
