import React from 'react';
import { PublicLegalLayout } from '../components/PublicLegalLayout';
import { Trash2, UserX, ShieldAlert, CheckCircle2, Clock, Mail, AlertTriangle } from 'lucide-react';

export const DataDeletion: React.FC = () => {
  return (
    <PublicLegalLayout
      title="Data Deletion Instructions"
      subtitle="Instructions and guidelines for Gym Owners, Administrators, and Members on how to request the deletion or removal of their personal data."
      lastUpdated="September 2026"
    >
      {/* Review Banner */}
      <div className="p-4 border border-gold/40 bg-gold/5 rounded flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-gold shrink-0 mt-0.5" />
        <div className="text-xs font-mono space-y-1">
          <p className="font-bold uppercase tracking-wider text-forest">
            Flagged for Legal & Operational Review:
          </p>
          <p className="text-grid">
            Missing Business & Legal Details: The application does not support automated self-serve deletion or complete database erasure. Deletions are processed manually upon verified request, subject to mandatory statutory tax retention obligations. Please confirm the formal business entity name, corporate office address, designated Data Protection Officer, and statutory accounting retention schedule before publication.
          </p>
        </div>
      </div>

      {/* 1. Policy Overview */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Trash2 className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">1. Overview & Operational Realities</h2>
        </div>
        <p>
          In accordance with applicable privacy principles and Meta WhatsApp Platform Policies, <strong>Iron Paradise</strong> provides a mechanism for individuals and gym administrators to request the deletion or removal of their personal data.
        </p>
        <p>
          <strong>No Automatic Self-Serve Deletion:</strong> The Iron Paradise software does not currently offer an automated self-serve deletion button or automated cascade. All deletion requests must be submitted directly to our administrative team and are processed manually.
        </p>
        <p>
          <strong>Limits on Complete Erasure:</strong> Complete deletion of all database records cannot be guaranteed or executed arbitrarily. Because the platform records financial transactions, subscription receipts, and administrative audit trails, certain records cannot be completely purged where needed for accounting integrity, fraud prevention, and statutory tax compliance under applicable laws.
        </p>
      </section>

      {/* 2. Who Can Request */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <UserX className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">2. How to Request Deletion</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border border-hairline p-5 bg-paper/50 rounded space-y-2">
            <h3 className="font-display font-semibold text-lg text-forest">A. For Gym Members</h3>
            <p className="text-sm text-grid leading-relaxed">
              If you are an enrolled gym member whose phone number and membership records are managed by a gym using Iron Paradise:
            </p>
            <ol className="list-decimal list-inside space-y-1.5 text-xs font-mono text-grid pt-1">
              <li>Contact your gym administrator directly to remove your profile from their member roster; OR</li>
              <li>Email our verified administrative contact at <span className="text-forest font-semibold">tkdheer@gmail.com</span> with the subject <code className="bg-forest/5 px-1 py-0.5 rounded">Member Data Deletion Request</code>.</li>
              <li>Include your registered mobile number (+91) and the specific name of your gym.</li>
            </ol>
          </div>

          <div className="border border-hairline p-5 bg-paper/50 rounded space-y-2">
            <h3 className="font-display font-semibold text-lg text-forest">B. For Gym Owners & Administrators</h3>
            <p className="text-sm text-grid leading-relaxed">
              If you are an active gym owner or administrator seeking closure of your gym account and associated data:
            </p>
            <ol className="list-decimal list-inside space-y-1.5 text-xs font-mono text-grid pt-1">
              <li>Submit an email from your verified administrator email address to <span className="text-forest font-semibold">tkdheer@gmail.com</span>.</li>
              <li>Specify your registered Gym Name, Admin Account Email, and reason for closure.</li>
              <li>Our team will manually verify ownership and execute manual removal of active staff accounts and member profiles.</li>
            </ol>
          </div>
        </div>
      </section>

      {/* 3. Handling Process */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">3. How Requests Are Handled</h2>
        </div>
        <p className="text-sm text-grid">
          Because automated deletion tools are not available in the platform, each verified request follows a manual workflow:
        </p>

        <div className="space-y-3">
          <div className="flex items-start gap-3 border border-hairline p-4 rounded bg-paper/30">
            <CheckCircle2 className="w-5 h-5 text-forest shrink-0 mt-0.5" />
            <div>
              <strong className="text-sm font-display text-forest">Step 1: Identity & Authorization Verification</strong>
              <p className="text-xs text-grid mt-1">
                We verify that the request originates from the legitimate owner of the account or registered phone number to prevent unauthorized destruction of gym records.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 border border-hairline p-4 rounded bg-paper/30">
            <CheckCircle2 className="w-5 h-5 text-forest shrink-0 mt-0.5" />
            <div>
              <strong className="text-sm font-display text-forest">Step 2: Manual Database Removal</strong>
              <p className="text-xs text-grid mt-1">
                Technical administrators manually remove or anonymize active member profiles, telephone numbers, message histories, and user credentials from active production tables.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 border border-hairline p-4 rounded bg-paper/30">
            <CheckCircle2 className="w-5 h-5 text-forest shrink-0 mt-0.5" />
            <div>
              <strong className="text-sm font-display text-forest">Step 3: Written Status Confirmation</strong>
              <p className="text-xs text-grid mt-1">
                Following manual administrative processing and verification, written confirmation is sent to the requester documenting the actions taken and identifying any financial records that must be statutorily retained.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Scope of Deletion vs. Retention */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">4. Scope of Erasure vs. Mandatory Retention</h2>
        </div>
        <p className="text-sm text-grid">
          To maintain transparency regarding what the system can and cannot erase:
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
          <div className="border border-mint/40 bg-mint/5 p-4 rounded space-y-1.5 text-forest">
            <strong className="uppercase font-bold tracking-wider flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-forest" />
              Eligible for Manual Erasure:
            </strong>
            <ul className="list-disc list-inside space-y-1 text-grid pt-1 font-body">
              <li>Member names, profile dates, and Indian phone numbers.</li>
              <li>Logged WhatsApp test messages and delivery receipts.</li>
              <li>Staff user login credentials (salted scrypt hashes) and active session cookies.</li>
              <li>Member photo URLs and subscription tier associations.</li>
            </ul>
          </div>

          <div className="border border-coral/40 bg-coral/5 p-4 rounded space-y-1.5 text-forest">
            <strong className="uppercase font-bold tracking-wider flex items-center gap-1.5 text-coral">
              <AlertTriangle className="w-4 h-4 text-coral" />
              Statutorily Retained (Cannot Be Arbitrarily Deleted):
            </strong>
            <ul className="list-disc list-inside space-y-1 text-grid pt-1 font-body">
              <li>Logged payment transactions, amounts, payment modes (<code className="font-mono text-[11px] bg-forest/5 px-1 py-0.5 rounded">Cash</code>, <code className="font-mono text-[11px] bg-forest/5 px-1 py-0.5 rounded">UPI</code>, <code className="font-mono text-[11px] bg-forest/5 px-1 py-0.5 rounded">Card</code>), and receipt records.</li>
              <li>System audit trail logs required for fraud prevention and financial compliance.</li>
              <li>These ledger records are retained in compliance with applicable Indian commercial tax laws and accounting guidelines.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* 5. Contact Information */}
      <section className="space-y-3 border-t border-hairline pt-6">
        <div className="flex items-center gap-2">
          <Mail className="w-5 h-5 text-forest" />
          <h2 className="text-2xl font-display font-bold text-forest">5. Official Data Deletion Contact</h2>
        </div>
        <p className="text-sm text-grid">
          All data removal requests should be sent to our verified administrative contact:
        </p>
        <div className="border border-hairline p-4 bg-paper/50 rounded font-mono text-xs space-y-1.5 text-forest">
          <p><strong>Iron Paradise Data Deletion Desk</strong></p>
          <p>Verified Administrative Contact: <a href="mailto:tkdheer@gmail.com" className="underline text-forest hover:opacity-80">tkdheer@gmail.com</a></p>
          <div className="text-grid text-[11px] pt-2 border-t border-hairline/60 mt-2 space-y-1">
            <p className="text-forest font-bold">[LEGAL REVIEW REQUIRED — MISSING BUSINESS DETAILS]:</p>
            <p>• Formal Registered Entity Name: [To be provided by business owner]</p>
            <p>• Physical Registered Corporate Office Address: [To be provided by business owner, India]</p>
            <p>• Designated Data Protection Officer (DPO): [Name & Contact to be designated]</p>
            <p>• Statutory Tax Retention Schedule: [Review with accounting counsel under Income Tax Act / GST Act]</p>
          </div>
        </div>
      </section>
    </PublicLegalLayout>
  );
};
