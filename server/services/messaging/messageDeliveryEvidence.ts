export interface MessageDeliveryEvidenceSource {
  provider: string | null;
  providerMessageId: string | null;
  status: string;
  providerStatus: string | null;
  deliveredAt: Date | null;
}

export function classifyMetaDeliveryEvidence(message: MessageDeliveryEvidenceSource) {
  const status = message.status.trim().toUpperCase();
  const providerStatus = (message.providerStatus || '').trim().toLowerCase();
  const hasProviderMessageId = Boolean(message.providerMessageId?.trim());
  const isMeta = message.provider === 'meta';
  const isOperatorOrTestOutcome =
    providerStatus === 'test_mode' ||
    providerStatus === 'retryable_failure' ||
    providerStatus.startsWith('operator_confirmed_');

  return {
    isWebhookVerifiedDelivered:
      isMeta && hasProviderMessageId && Boolean(message.deliveredAt) && status === 'DELIVERED',
    isWebhookVerifiedFailed:
      isMeta && hasProviderMessageId && status === 'FAILED' && !isOperatorOrTestOutcome,
  };
}
