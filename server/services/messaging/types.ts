export interface WhatsAppTemplateSendInput {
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

