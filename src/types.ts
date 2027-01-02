export type MemberStatus = 'Active' | 'Expiring Soon' | 'Expired' | (string & {});
export type PaymentMode = 'UPI' | 'Cash' | 'Card';
export type PaymentStatus = 'Completed' | 'Pending' | 'Failed';
export type MessageType = 
  | 'Expiry Reminder' 
  | 'Pending Dues' 
  | 'Membership Expired' 
  | 'Payment Due' 
  | 'Broadcast' 
  | 'Overdue Reminder' 
  | (string & {});
export type MessageStatus = 
  | 'Delivered' 
  | 'DELIVERED'
  | 'Failed' 
  | 'FAILED'
  | 'Sent' 
  | 'SENT'
  | 'Recorded' 
  | 'Recorded / Not Sent' 
  | (string & {});

export interface MemberPaymentSummary {
  membershipFee: number | null;
  totalPaid: number | null;
  pendingAmount: number | null;
  lastPayment: number | null;
  lastPaymentDate: string | null;
  paymentMode: string | null;
  hasCycle?: boolean;
  cycleNumber?: number | null;
  cycle?: {
    id: string;
    cycleNumber: number;
    planName: string;
    startDate: string;
    expiryDate: string;
    dueDate?: string | null;
    planPrice: number;
    amountPaid: number;
    balanceDue: number;
    status: string;
    reconciliationStatus?: string;
  } | null;
}

export interface Member {
  id: string;
  name: string;
  phone: string;
  photo_url: string;
  plan: string;
  status: MemberStatus;
  start_date: string;
  expiry_date: string;
  pending_dues: number;
  due_date?: string | null;
  whatsappConsentStatus?: string;
  whatsappConsentAt?: string | null;
  whatsappConsentSource?: string | null;
  whatsappConsentWithdrawnAt?: string | null;
  whatsappConsentPhone?: string | null;
  archivedAt?: string | null;
  paymentSummary?: MemberPaymentSummary | null;
}

export interface Payment {
  id: string;
  member_id: string;
  memberId?: string;
  amount: number;
  mode: PaymentMode;
  date: string;
  status: PaymentStatus;
  receipt_url?: string;
  createdAt?: string;
  member?: {
    id: string;
    name: string;
    phone: string;
    photo_url?: string;
    plan?: string;
    pending_dues?: number;
    due_date?: string | null;
  };
  cycleId?: string | null;
  cycle?: {
    id: string;
    cycleNumber: number;
    planName: string;
    planDurationMonths: number;
    planPrice: number;
    startDate: string;
    expiryDate: string;
    dueDate?: string | null;
    amountPaid: number;
    balanceDue: number;
    status: string;
    reconciliationStatus: string;
    isLegacy: boolean;
    payments?: Array<{
      id: string;
      amount: number;
      date: string;
      createdAt: string | Date;
    }>;
  } | null;
}

export interface Message {
  id: string;
  member_id: string;
  type: MessageType;
  status: MessageStatus;
  sent_at: string;
  createdAt?: string;
  channel?: string | null;
  provider?: string | null;
  providerMessageId?: string | null;
  providerStatus?: string | null;
  deliveredAt?: string | null;
  isWebhookVerifiedDelivered?: boolean;
  isWebhookVerifiedFailed?: boolean;
  member?: {
    id: string;
    name: string;
    phone: string;
    photo_url?: string;
  };
}

export interface ReminderConfig {
  id?: string;
  gymId?: string;
  type: '7-day' | '3-day' | 'expired' | 'pending-dues' | 'overdue' | string;
  is_active: boolean;
  template_text: string;
}

export interface MembershipPlan {
  id: string;
  name: string;
  durationMonths: number;
  price: number;
  isActive: boolean;
}

export interface ReminderPreviewMember {
  id: string;
  name: string;
  phone: string;
  plan: string;
  status: string;
  expiryDate: string;
  expiryDateFormatted: string;
  dueDate?: string | null;
  dueDateFormatted?: string | null;
  totalFee?: number | string;
  amountPaid?: number | string;
  pendingDues?: number | string;
  templateName: string;
  language: string;
  header: string;
  footer: string;
  parameters: string[];
  missingData?: string[];
  templateReadiness?: 'READY' | 'NOT READY FOR SENDING' | string;
  sendReadiness?: 'READY' | 'NOT READY FOR SENDING' | 'NOT ELIGIBLE FOR SENDING' | string;
  previewText: string;
  consentStatus: 'Consent Not Verified' | 'Consent Verified' | 'Opted Out' | string;
  consentAuthorized?: boolean;
  consentPhone?: string | null;
  consentSource?: string | null;
  consentAt?: string | null;
}

export interface ReminderPreviewGroup {
  type: '7-day' | '3-day' | 'expired' | 'pending-dues' | (string & {});
  targetExpiryDate: string;
  targetExpiryDateFormatted: string;
  daysRemaining: number;
  configActive: boolean;
  configLabel?: string;
  preferenceNote?: string;
  isConfigured?: boolean;
  templateName: string;
  language: string;
  header: string;
  footer: string;
  parameterOrder: string[];
  count: number;
  members: ReminderPreviewMember[];
}

export interface ReminderPreviewResponse {
  success: boolean;
  timezone: string;
  today: string;
  targetDate7Days: string;
  targetDate3Days: string;
  targetDateExpired: string;
  groups: {
    sevenDay: ReminderPreviewGroup;
    threeDay: ReminderPreviewGroup;
    expired: ReminderPreviewGroup;
    pendingDues: ReminderPreviewGroup;
  };
}

export interface DryRunCandidateEvaluation {
  memberId: string;
  memberName: string;
  maskedPhone: string;
  plan: string;
  status: string;
  eligibilityStatus: 'ELIGIBLE' | 'BLOCKED';
  blockReasons: string[];
  consent: {
    status: 'Consent Verified' | 'Consent Not Verified' | 'Opted Out';
    isAuthorized: boolean;
    rawStatus: string;
    source: string | null;
    phoneMatch: boolean;
  };
  templateData: {
    isReady: boolean;
    missingFields: string[];
    parameters: string[];
  };
  duplicateRisk: {
    hasPriorSend: boolean;
    isCurrentCycleDuplicate?: boolean;
    hasOlderCycleSend?: boolean;
    priorSendCount: number;
    olderCycleSendCount?: number;
    warning: string | null;
    cycleRiskNote?: string | null;
    priorSendDates: string[];
    olderSendDates?: string[];
    cycleStartDate?: string;
  };
  details: {
    expiryDate?: string;
    expiryDateFormatted?: string;
    dueDate?: string | null;
    dueDateFormatted?: string;
    dueCategory?: 'OVERDUE' | 'UNPAID_CURRENT' | 'NO_DUE_DATE';
    renewalFee?: number | string;
    gymContact?: string;
    totalFee?: number | string;
    amountPaid?: number | string;
    pendingDues?: number;
    isReconciled?: boolean;
  };
}

export interface DryRunReminderTypeResult {
  type: '7-day' | '3-day' | 'expired' | 'pending-dues';
  title: string;
  templateName: string;
  language: string;
  preferenceState: {
    is_active: boolean;
    label: string;
  };
  targetCondition: string;
  qualifyingCount: number;
  eligibleCount: number;
  blockedCount: number;
  missingConfigWarnings: string[];
  possibleDuplicateWarnings: string[];
  candidates: DryRunCandidateEvaluation[];
}

export interface DryRunResponse {
  success: boolean;
  dryRun: true;
  mode: 'READ_ONLY_EVALUATION';
  evaluationTimestamp: string;
  timezone: string;
  today: string;
  gym: {
    id: string;
    name: string;
    phone: string | null;
    status: string;
    isActive: boolean;
  };
  productionDispatchBlocked: boolean;
  productionBlockers: string[];
  overallSummary: {
    totalQualifyingCandidates: number;
    totalEligible: number;
    totalBlocked: number;
    totalPossibleDuplicates: number;
  };
  reminders: {
    sevenDay: DryRunReminderTypeResult;
    threeDay: DryRunReminderTypeResult;
    expired: DryRunReminderTypeResult;
    pendingDues: DryRunReminderTypeResult;
  };
}


