type WhatsAppTextInput = {
  to: string;
  body: string;
  previewUrl?: boolean;
};

type WhatsAppSendResult = {
  provider: "Meta WhatsApp Cloud API";
  status: "Sent";
  httpStatus: number;
  normalizedTo: string;
  messageType: "text" | "template";
  messageId?: string;
  raw?: unknown;
};

export class WhatsAppProviderError extends Error {
  details: {httpStatus?: number; code?: number; subcode?: number; providerDetails?: string; templateRequired?: boolean};

  constructor(message: string, details: {httpStatus?: number; code?: number; subcode?: number; providerDetails?: string; templateRequired?: boolean} = {}) {
    super(message);
    this.name = "WhatsAppProviderError";
    this.details = details;
  }
}

export function normaliseWhatsAppPhone(rawPhone: string, defaultCountryCode = "234") {
  const input = String(rawPhone || "").trim();
  const digits = input.replace(/\D/g, "");

  if (!digits) throw new WhatsAppProviderError("WhatsApp recipient phone is required.");

  if (input.startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith(defaultCountryCode)) return digits;
  if (digits.startsWith("0")) return `${defaultCountryCode}${digits.slice(1)}`;

  throw new WhatsAppProviderError("WhatsApp recipient must include a country code.");
}

function getMetaConfig() {
  const accessToken = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_CLOUD_API_VERSION || "v23.0";

  if (!accessToken) {
    throw new Error("WHATSAPP_CLOUD_ACCESS_TOKEN is not configured.");
  }

  if (!phoneNumberId) {
    throw new Error("WHATSAPP_CLOUD_PHONE_NUMBER_ID is not configured.");
  }

  return {accessToken, phoneNumberId, apiVersion};
}

export async function sendWhatsAppTextMessage(
  input: WhatsAppTextInput,
): Promise<WhatsAppSendResult> {
  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);

  if (!input.body || !input.body.trim()) {
    throw new Error("WhatsApp message body is required.");
  }

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: {
          preview_url: input.previewUrl ?? true,
          body: input.body,
        },
      }),
    },
  );

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      payload?.error?.message ||
      payload?.message ||
      `WhatsApp send failed with HTTP ${response.status}.`;
    const code = Number(payload?.error?.code) || undefined;
    const providerDetails = payload?.error?.error_data?.details || undefined;
    const templateRequired = code === 131047;
    throw new WhatsAppProviderError(
      templateRequired
        ? "An approved WhatsApp payment-notification template is required outside the 24-hour customer-service window."
        : message,
      {httpStatus: response.status, code, subcode: Number(payload?.error?.error_subcode) || undefined, providerDetails, templateRequired},
    );
  }

  return {
    provider: "Meta WhatsApp Cloud API",
    status: "Sent",
    httpStatus: response.status,
    normalizedTo: to,
    messageType: "text",
    messageId: payload?.messages?.[0]?.id,
    raw: payload,
  };
}

export type WhatsAppReplyButton = {id: string; title: string};

export async function sendWhatsAppButtonsMessage(input: {
  to: string;
  body: string;
  buttons: WhatsAppReplyButton[];
}): Promise<WhatsAppSendResult> {
  if (!input.buttons.length || input.buttons.length > 3) {
    throw new Error("WhatsApp reply-button messages support 1-3 buttons.");
  }

  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "interactive",
        interactive: {
          type: "button",
          body: {text: input.body.slice(0, 1024)},
          action: {
            buttons: input.buttons.map((button) => ({
              type: "reply",
              reply: {id: button.id.slice(0, 256), title: button.title.slice(0, 20)},
            })),
          },
        },
      }),
    },
  );

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message = payload?.error?.message || `WhatsApp send failed with HTTP ${response.status}.`;
    const code = Number(payload?.error?.code) || undefined;
    throw new WhatsAppProviderError(message, {
      httpStatus: response.status,
      code,
      subcode: Number(payload?.error?.error_subcode) || undefined,
      providerDetails: payload?.error?.error_data?.details || undefined,
      templateRequired: code === 131047,
    });
  }

  return {
    provider: "Meta WhatsApp Cloud API",
    status: "Sent",
    httpStatus: response.status,
    normalizedTo: to,
    messageType: "text",
    messageId: payload?.messages?.[0]?.id,
    raw: payload,
  };
}

export type WhatsAppListRow = {id: string; title: string; description?: string};
export async function sendWhatsAppUrlButton(input: {to: string; body: string; label: string; url: string}) {
  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual", to: normaliseWhatsAppPhone(input.to), type: "interactive",
      interactive: {type: "cta_url", body: {text: input.body.slice(0, 1024)},
        action: {name: "cta_url", parameters: {display_text: input.label.slice(0, 20), url: input.url}}},
    }),
    signal: AbortSignal.timeout(8_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.messages?.[0]?.id) {
    throw new WhatsAppProviderError("WhatsApp rejected the shop button.", {httpStatus: response.status, code: Number(result?.error?.code) || undefined});
  }
}

export type WhatsAppListSection = {title: string; rows: WhatsAppListRow[]};

export async function sendWhatsAppListMessage(input: {
  to: string;
  header?: string;
  body: string;
  buttonLabel: string;
  sections: WhatsAppListSection[];
}): Promise<WhatsAppSendResult> {
  const totalRows = input.sections.reduce((sum, section) => sum + section.rows.length, 0);
  if (!totalRows || totalRows > 10) {
    throw new Error("WhatsApp list messages support 1-10 total rows across all sections.");
  }

  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "interactive",
        interactive: {
          type: "list",
          ...(input.header ? {header: {type: "text", text: input.header.slice(0, 60)}} : {}),
          body: {text: input.body.slice(0, 1024)},
          action: {
            button: input.buttonLabel.slice(0, 20),
            sections: input.sections.map((section) => ({
              title: section.title.slice(0, 24),
              rows: section.rows.map((row) => ({
                id: row.id.slice(0, 200),
                title: row.title.slice(0, 24),
                ...(row.description ? {description: row.description.slice(0, 72)} : {}),
              })),
            })),
          },
        },
      }),
    },
  );

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message = payload?.error?.message || `WhatsApp send failed with HTTP ${response.status}.`;
    const code = Number(payload?.error?.code) || undefined;
    throw new WhatsAppProviderError(message, {
      httpStatus: response.status,
      code,
      subcode: Number(payload?.error?.error_subcode) || undefined,
      providerDetails: payload?.error?.error_data?.details || undefined,
      templateRequired: code === 131047,
    });
  }

  return {
    provider: "Meta WhatsApp Cloud API",
    status: "Sent",
    httpStatus: response.status,
    normalizedTo: to,
    messageType: "text",
    messageId: payload?.messages?.[0]?.id,
    raw: payload,
  };
}

export async function sendWhatsAppNativeCatalogue(input: {
  to: string;
  catalogueId: string;
  page?: {index: number; total: number};
  sections: Array<{title: string; retailerIds: string[]}>;
}): Promise<WhatsAppSendResult> {
  const count = input.sections.reduce((sum, section) => sum + section.retailerIds.length, 0);
  if (!count || count > 30 || input.sections.length > 10) throw new Error("Invalid WhatsApp catalogue selection.");

  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "interactive",
      interactive: {
        type: "product_list",
        header: {type: "text", text: input.page && input.page.total > 1 ? `OneFarmTech produce · ${input.page.index + 1}/${input.page.total}` : "OneFarmTech produce"},
        body: {text: "Open the products, add the items and quantities you want, then send your basket here. We’ll confirm prices and availability before payment. If photos don’t open, send “browse list” for tappable categories."},
        action: {
          catalog_id: input.catalogueId,
          sections: input.sections.map(({title, retailerIds}) => ({title, product_items: retailerIds.map((id) => ({product_retailer_id: id}))})),
        },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.messages?.[0]?.id) {
    throw new WhatsAppProviderError("WhatsApp could not send the native catalogue.", {httpStatus: response.status, code: Number(payload?.error?.code) || undefined});
  }
  return {provider: "Meta WhatsApp Cloud API", status: "Sent", httpStatus: response.status, normalizedTo: to, messageType: "text", messageId: payload.messages[0].id, raw: payload};
}

export async function sendWhatsAppStorefront(input: {to: string; thumbnailRetailerId: string}): Promise<WhatsAppSendResult> {
  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual", to, type: "interactive",
      interactive: {
        type: "catalog_message",
        body: {text: "Open the catalogue, add all the products you need, then send one basket. We’ll check your items and prices before payment. If the cards don’t load, type ‘browse list’."},
        action: {name: "catalog_message", parameters: {thumbnail_product_retailer_id: input.thumbnailRetailerId}},
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.messages?.[0]?.id) {
    throw new WhatsAppProviderError("WhatsApp could not open the native catalogue.", {httpStatus: response.status, code: Number(payload?.error?.code) || undefined});
  }
  return {provider: "Meta WhatsApp Cloud API", status: "Sent", httpStatus: response.status, normalizedTo: to, messageType: "text", messageId: payload.messages[0].id, raw: payload};
}

export async function sendWhatsAppOrderFlow(input: {to: string; flowId: string; flowToken: string; data: Record<string, unknown>}): Promise<WhatsAppSendResult> {
  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual", to, type: "interactive",
      interactive: {
        type: "flow",
        body: {text: "Select several products in one form, then review one basket. Nothing is charged here."},
        action: {name: "flow", parameters: {flow_message_version: "3", flow_id: input.flowId, flow_token: input.flowToken,
          flow_cta: "Choose products", flow_action: "navigate", flow_action_payload: {screen: "ORDER", data: {...input.data, selection_token: input.flowToken}}}},
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.messages?.[0]?.id) throw new WhatsAppProviderError("WhatsApp could not send the order form.", {httpStatus: response.status, code: Number(result?.error?.code) || undefined});
  return {provider: "Meta WhatsApp Cloud API", status: "Sent", httpStatus: response.status, normalizedTo: to, messageType: "text", messageId: result.messages[0].id, raw: result};
}

export async function sendWhatsAppPaymentTemplate(input: {to: string; buyerName: string; orderCode: string; amount: string; reference: string; paymentUrl: string}) {
  const templateName = process.env.WHATSAPP_PAYMENT_TEMPLATE_NAME?.trim();
  if (!templateName) {
    throw new WhatsAppProviderError("An approved WhatsApp payment-notification template is required. Configure WHATSAPP_PAYMENT_TEMPLATE_NAME before retrying.", {templateRequired: true});
  }
  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "template",
      template: {
        name: templateName,
        language: {code: process.env.WHATSAPP_PAYMENT_TEMPLATE_LANGUAGE || "en"},
        components: [{type: "body", parameters: [input.buyerName, input.orderCode, input.amount, input.reference, input.paymentUrl].map((text) => ({type: "text", text}))}],
      },
    }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new WhatsAppProviderError(payload?.error?.message || `WhatsApp send failed with HTTP ${response.status}.`, {
      httpStatus: response.status,
      code: Number(payload?.error?.code) || undefined,
      subcode: Number(payload?.error?.error_subcode) || undefined,
      providerDetails: payload?.error?.error_data?.details || undefined,
      templateRequired: Number(payload?.error?.code) === 131047,
    });
  }
  return {provider: "Meta WhatsApp Cloud API" as const, status: "Sent" as const, httpStatus: response.status, normalizedTo: to, messageType: "template" as const, messageId: payload?.messages?.[0]?.id, raw: payload};
}

// Deliberately carries no access code. Meta classifies any code-bearing
// template as AUTHENTICATION and rejects it under UTILITY, so this is the
// approval notice only -- the code itself goes by email.
export async function sendWhatsAppBuyerInviteTemplate(input: {
  to: string;
  buyerName: string;
  loginUrl: string;
}) {
  const templateName =
    process.env.WHATSAPP_BUYER_INVITE_TEMPLATE_NAME?.trim();

  if (!templateName) {
    throw new WhatsAppProviderError(
      "An approved WhatsApp buyer-access template is required. Configure WHATSAPP_BUYER_INVITE_TEMPLATE_NAME before retrying.",
      {templateRequired: true},
    );
  }

  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: {
          name: templateName,
          language: {
            code:
              process.env.WHATSAPP_BUYER_INVITE_TEMPLATE_LANGUAGE || "en",
          },
          components: [
            {
              type: "body",
              parameters: [
                input.buyerName,
                input.loginUrl,
              ].map((text) => ({type: "text", text})),
            },
          ],
        },
      }),
    },
  );

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new WhatsAppProviderError(
      payload?.error?.message ||
        `WhatsApp send failed with HTTP ${response.status}.`,
      {
        httpStatus: response.status,
        code: Number(payload?.error?.code) || undefined,
        subcode: Number(payload?.error?.error_subcode) || undefined,
        providerDetails: payload?.error?.error_data?.details || undefined,
        templateRequired: Number(payload?.error?.code) === 131047,
      },
    );
  }

  return {
    provider: "Meta WhatsApp Cloud API" as const,
    status: "Sent" as const,
    httpStatus: response.status,
    normalizedTo: to,
    messageType: "template" as const,
    messageId: payload?.messages?.[0]?.id,
    raw: payload,
  };
}

// AUTHENTICATION templates carry no free body text and Meta requires the
// code to appear twice at send time: once as the body {{1}} substitution,
// once as the copy-code button's own parameter (sub_type "url", index 0).
// Both must be the same value or the button copies the wrong thing.
export async function sendWhatsAppOtpTemplate(input: {to: string; code: string}) {
  const templateName = process.env.WHATSAPP_LOGIN_CODE_TEMPLATE_NAME?.trim();
  if (!templateName) {
    throw new WhatsAppProviderError(
      "An approved WhatsApp login-code template is required. Configure WHATSAPP_LOGIN_CODE_TEMPLATE_NAME before retrying.",
      {templateRequired: true},
    );
  }

  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "template",
      template: {
        name: templateName,
        language: {code: process.env.WHATSAPP_LOGIN_CODE_TEMPLATE_LANGUAGE || "en_US"},
        components: [
          {type: "body", parameters: [{type: "text", text: input.code}]},
          {type: "button", sub_type: "url", index: 0, parameters: [{type: "text", text: input.code}]},
        ],
      },
    }),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new WhatsAppProviderError(payload?.error?.message || `WhatsApp send failed with HTTP ${response.status}.`, {
      httpStatus: response.status,
      code: Number(payload?.error?.code) || undefined,
      subcode: Number(payload?.error?.error_subcode) || undefined,
      providerDetails: payload?.error?.error_data?.details || undefined,
      templateRequired: Number(payload?.error?.code) === 131047,
    });
  }

  return {
    provider: "Meta WhatsApp Cloud API" as const,
    status: "Sent" as const,
    httpStatus: response.status,
    normalizedTo: to,
    messageType: "template" as const,
    messageId: payload?.messages?.[0]?.id,
    raw: payload,
  };
}

// Template-backed alternative to the plain-text admin payment alert in
// statusReply.ts -- a template isn't limited to Meta's 24-hour customer
// service window, so it reaches ADMIN_ALERT_WHATSAPP_NUMBER even if that
// number hasn't messaged the business number recently.
export async function sendWhatsAppAdminAlertTemplate(input: {
  to: string;
  orderCode: string;
  buyerName: string;
  amount: string;
  buyerPhone: string;
}) {
  const templateName = process.env.WHATSAPP_ADMIN_ALERT_TEMPLATE_NAME?.trim();
  if (!templateName) {
    throw new WhatsAppProviderError(
      "An approved WhatsApp admin-alert template is required. Configure WHATSAPP_ADMIN_ALERT_TEMPLATE_NAME before retrying.",
      {templateRequired: true},
    );
  }

  const {accessToken, phoneNumberId, apiVersion} = getMetaConfig();
  const to = normaliseWhatsAppPhone(input.to);

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "template",
      template: {
        name: templateName,
        language: {code: process.env.WHATSAPP_ADMIN_ALERT_TEMPLATE_LANGUAGE || "en_US"},
        components: [
          {
            type: "body",
            parameters: [input.orderCode, input.buyerName, input.amount, input.buyerPhone].map((text) => ({type: "text", text})),
          },
        ],
      },
    }),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new WhatsAppProviderError(payload?.error?.message || `WhatsApp send failed with HTTP ${response.status}.`, {
      httpStatus: response.status,
      code: Number(payload?.error?.code) || undefined,
      subcode: Number(payload?.error?.error_subcode) || undefined,
      providerDetails: payload?.error?.error_data?.details || undefined,
      templateRequired: Number(payload?.error?.code) === 131047,
    });
  }

  return {
    provider: "Meta WhatsApp Cloud API" as const,
    status: "Sent" as const,
    httpStatus: response.status,
    normalizedTo: to,
    messageType: "template" as const,
    messageId: payload?.messages?.[0]?.id,
    raw: payload,
  };
}
