import React from 'react';
import { PublicLegalLayout } from '../components/PublicLegalLayout';
import { ShieldCheck, Database, MessageSquare, Lock, Share2, Mail, AlertTriangle } from 'lucide-react';

export const PrivacyPolicy: React.FC = () => {
  return (
    <PublicLegalLayout
      title="Privacy Policy"
      subtitle="How Iron Paradise collects, processes, and protects gym administration data, membership records, payment histories, and WhatsApp notifications."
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
            Missing Business & Legal Details: Please confirm and insert your formal Registered Corporate Entity Name, Corporate Identification Number (CIN), registered physical office address in India, and the designated Data Protection Officer details before formal regulatory publication.
          </p>
        </div>
      </div>

      {/* 1. Introduction */}
      <section className="space-y-3">
        <h2 className="text-2xl font-display font-bold text-forest">1. Overview & Service Scope</h2>
        <p>
          Iron Paradise ("we", "our", or "the Platform") operates a gym management platform designed for gym owners and administrators ("Gym Administrators") to organize memberships, record subscription payments, manage dues, and dispatch transactional notifications to enrolled gym members ("Members").
        </p>
        <p>
          This Privacy Policy explains what personal data is collected when Gym Administrators register and operate an account, how Member information is processed on behalf of gyms, and how our WhatsApp messaging integration handles transactional communications.
        </p>
      </section>

      {/* 2. Data Collected */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Database className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">2. Information We Collect</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border border-hairline p-5 bg-paper/50 rounded">
            <h3 className="font-display font-semibold text-lg text-forest mb-2">A. Gym & Administrator Data</h3>
            <ul className="list-disc list-inside space-y-1.5 text-sm text-grid">
              <li>Gym Name, slug identifier, and operational status.</li>
              <li>Administrator Name and administrative email address.</li>
              <li>Encrypted account credentials (hashed using salted scrypt via Node.js cryptographic scrypt with a secure 16-byte random salt and 64-byte key; plain-text passwords are never stored).</li>
              <li>Role permissions (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">admin</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">super_admin</code>) and active session tokens.</li>
            </ul>
          </div>

          <div className="border border-hairline p-5 bg-paper/50 rounded">
            <h3 className="font-display font-semibold text-lg text-forest mb-2">B. Member Records (Stored by Gym)</h3>
            <ul className="list-disc list-inside space-y-1.5 text-sm text-grid">
              <li>Member Full Name.</li>
              <li>Recipient Mobile Number (formatted for Indian mobile networks, e.g., +91 / 10 digits).</li>
              <li>Membership plan tier, start date, and expiry/renewal due date.</li>
              <li>Membership status (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Active</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Overdue</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Inactive</code>).</li>
            </ul>
          </div>
        </div>
      </section>

      {/* 3. Payments & Receipts */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">3. Membership & Payment Records</h2>
        </div>
        <p>
          Gym Administrators log payment transactions directly into the application. For each logged transaction, the platform records:
        </p>
        <ul className="list-disc list-inside space-y-1 text-sm text-grid pl-2">
          <li>Payment amount, payment date, and transaction identifier.</li>
          <li>Payment mode (supported modes: <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Cash</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">UPI</code>, and <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">Card</code> only).</li>
          <li>Membership subscription billing cycle dates and administrative notes.</li>
          <li>Generated digital payment receipt numbers and timestamp records.</li>
        </ul>
        <p className="text-sm text-grid">
          <strong>Note on Card & Payment Data:</strong> The platform does not store, collect, or process raw credit/debit card numbers (PAN), CVVs, or card PINs. All payment entries in the platform are administrative ledger records entered manually by the gym manager.
        </p>
      </section>

      {/* 4. WhatsApp Notifications */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">4. WhatsApp Notifications & Integration Status</h2>
        </div>
        <p>
          Iron Paradise includes an integration with the official <strong>Meta WhatsApp Cloud API (Graph API)</strong>. The current operational scope of this integration is:
        </p>
        <div className="border border-hairline p-5 bg-paper/50 rounded space-y-3 text-sm text-grid">
          <div>
            <strong className="text-forest">Controlled Test Messaging:</strong> Controlled real test sending is supported and functional for individual verified recipients under direct administrator action using pre-approved Meta WhatsApp Business templates (such as <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">hello_world</code>).
          </div>
          <div>
            <strong className="text-forest">Automated Reminders & Broadcasts Not Connected:</strong> Automated external reminders (e.g., cron-scheduled overdue renewals or background expiration alerts) and mass broadcast delivery campaigns are <strong>not yet connected</strong> and are not active in production.
          </div>
          <div>
            <strong className="text-forest">Delivery Receipts & Webhooks:</strong> When a controlled message is dispatched, Meta provides a unique message identifier (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">wamid</code>). The server handles incoming status webhooks at <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">POST /api/webhooks/meta-whatsapp</code> to record delivery timestamps (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">deliveredAt</code>) and status updates (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">SENT</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">DELIVERED</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">FAILED</code>).
          </div>
          <div>
            <strong className="text-forest">Webhook Verification:</strong> Incoming Meta webhooks are verified using SHA-256 HMAC cryptographic signatures (<code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">X-Hub-Signature-256</code>) against the configured application secret.
          </div>
        </div>
      </section>

      {/* 5. Data Sharing */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Share2 className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">5. Service Providers & Data Sharing</h2>
        </div>
        <p>
          We do <strong>not</strong> sell, rent, or lease gym data or member personal information to third parties, data aggregators, or advertising networks. Personal data is shared exclusively with essential infrastructure providers:
        </p>
        <ul className="list-disc list-inside space-y-2 text-sm text-grid pl-2">
          <li>
            <strong>Meta Platforms, Inc. (WhatsApp Cloud API):</strong> Used solely when a controlled test message is triggered, transmitting recipient phone number and template parameters.
          </li>
          <li>
            <strong>Database & Cloud Hosting:</strong> Secure, cloud-hosted PostgreSQL database (Neon) and cloud runtime infrastructure with encrypted storage.
          </li>
          <li>
            <strong>Legal & Regulatory Authorities:</strong> We may disclose data if required by applicable Indian or international law, court order, or governmental regulation.
          </li>
        </ul>
      </section>

      {/* 6. Security */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Lock className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">6. Data Security & Storage Architecture</h2>
        </div>
        <p>
          We employ technical and organizational measures designed to protect information within the platform:
        </p>
        <ul className="list-disc list-inside space-y-1.5 text-sm text-grid pl-2">
          <li><strong>Transport Layer Security:</strong> All web traffic and API calls are encrypted in transit over HTTPS (TLS encryption provided by the reverse proxy and hosting environment).</li>
          <li><strong>Multi-Tenant Data Isolation:</strong> Member profiles, payment records, and message logs are strictly segregated by <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">gymId</code>. Administrators can only view or query records belonging to their registered gym.</li>
          <li><strong>Credential Hashing:</strong> Passwords undergo salted scrypt cryptographic hashing before database storage. Plaintext passwords are never stored.</li>
          <li><strong>Session Security:</strong> Authentication is handled via secure HTTP cookies with <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">HttpOnly</code>, <code className="font-mono text-xs bg-forest/5 px-1 py-0.5 rounded">SameSite</code>, and token expiration protections.</li>
          <li><strong>Rate Limiting & Protection:</strong> Security headers (Helmet) and rate-limiting safeguards protect API endpoints.</li>
        </ul>
      </section>

      {/* 7. Contact */}
      <section className="space-y-3 border-t border-hairline pt-6">
        <div className="flex items-center gap-2">
          <Mail className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">7. Contact Information</h2>
        </div>
        <p className="text-sm text-grid">
          If you have questions regarding this Privacy Policy, your personal data, or our data handling practices, please contact our administrative desk:
        </p>
        <div className="border border-hairline p-4 bg-paper/50 rounded font-mono text-xs space-y-1.5 text-forest">
          <p><strong>Iron Paradise Privacy Contact</strong></p>
          <p>Verified Administrative Contact: <a href="mailto:tkdheer@gmail.com" className="underline text-forest hover:opacity-80">tkdheer@gmail.com</a></p>
          <div className="text-grid text-[11px] pt-2 border-t border-hairline/60 mt-2 space-y-1">
            <p className="text-forest font-bold">[LEGAL REVIEW REQUIRED — MISSING BUSINESS DETAILS]:</p>
            <p>• Formal Registered Entity Name: [To be provided by business owner]</p>
            <p>• Corporate Identification Number (CIN): [To be provided by business owner]</p>
            <p>• Registered Physical Office Address: [To be provided by business owner, India]</p>
            <p>• Designated Data Protection Officer (DPO): [Name & Contact to be designated]</p>
          </div>
        </div>
      </section>
    </PublicLegalLayout>
  );
};
