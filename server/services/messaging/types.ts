export interface WhatsAppTemplateSendInput {
  /** Required by the tenant provider resolver; ignored by Meta payload construction. */
  gymId?: string;
  to: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
}

export interface MetaProviderSuccess {
  ok: true;
  provider: 'meta';
  providerMessageId: string;
  providerStatus: string;
}

export interface MetaProviderFailure {
  ok: false;
  provider: 'meta';
  failureReason: string;
  retryable: boolean;
  /** Only an explicit rejection permits automatic retry. */
  outcome?: 'rejected' | 'unknown';
}

export type MetaProviderResult = MetaProviderSuccess | MetaProviderFailure;

export interface MetaTemplatePayload {
  messaging_product: 'whatsapp';
  to: string;
  type: 'template';
  template: {
    name: string;
    language: {
      code: string;
    };
    components?: Array<{
      type: 'body';
      parameters: Array<{
        type: 'text';
        text: string;
      }>;
    }>;
  };
}

export type WhatsAppProviderFn = (
  input: WhatsAppTemplateSendInput
) => Promise<MetaProviderResult>;

/** Transport selected only by an application composition root, never by HTTP. */
export interface WhatsAppProviderTransport {
  readonly kind: 'production-meta' | 'test-canned';
  send(input: WhatsAppTemplateSendInput): Promise<MetaProviderResult>;
}

