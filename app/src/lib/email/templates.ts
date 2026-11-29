type EmailContent = {subject: string; text: string; html: string};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character] || character);
}

function content(subject: string, lines: Array<string | null | undefined>): EmailContent {
  const clean = lines.filter((line): line is string => Boolean(line));
  return {
    subject,
    text: clean.join("\n\n"),
    html: clean.map((line) => `<p>${escapeHtml(line).replace(/\n/g, "<br>")}</p>`).join(""),
  };
}

export const emailTemplates = {
  whatsappSupport: (conversationUrl: string) => {
    const title = "OneFarmTech: WhatsApp customer needs support";
    const summary = "A customer asked to speak to the OneFarmTech support team on WhatsApp. Open the conversation to see their latest message and reply from the OneFarmTech number.";
    return {subject: title, text: `${summary}\n\n${conversationUrl}`, html: `<p>${escapeHtml(summary)}</p><p><a href="${escapeHtml(conversationUrl)}">Open WhatsApp conversation</a></p>`};
  },
  careerAcknowledgement: (name: string, role: string) => content("We received your OneFarmTech application", [
    `Hello ${name},`, `Your application for ${role} has been received. Our team will review it and contact you if your experience matches the opportunity.`, "OneFarmTech",
  ]),
  supplierAcknowledgement: (name: string) => content("We received your OneFarmTech supplier enquiry", [
    `Hello ${name},`, "Your supplier or partner enquiry has been received. Our team will review your supply details and follow up.", "OneFarmTech",
  ]),
  supplierAdmin: (business: string, relationship: string, url: string) => content("New supplier / partner enquiry", [
    `Business: ${business}`, `Relationship: ${relationship}`, `Review: ${url}/admin/contact-enquiries?type=supplier`,
  ]),
  contactAdminEmail: (input: {
    name: string;
    organisation: string;
    email: string;
    phone: string;
    enquiryType: string;
    message: string;
  }) => content(`Website enquiry: ${input.enquiryType}`, [
    `Name: ${input.name}`,
    `Organisation: ${input.organisation || "Not provided"}`,
    `Email: ${input.email || "Not provided"}`,
    `Phone: ${input.phone || "Not provided"}`,
    `Type: ${input.enquiryType}`,
    "",
    input.message,
  ]),
  contactAcknowledgement: (name: string) => content("We received your OneFarmTech enquiry", [
    `Hello ${name},`, "Your enquiry has been received. Our team will review it and follow up using the details you provided.", "OneFarmTech",
  ]),
  contactAdmin: (name: string, type: string, message: string, url: string) => content(`New contact enquiry: ${type}`, [
    `From: ${name}`, `Type: ${type}`, message, `Review: ${url}/admin/contact-enquiries`,
  ]),
  accountRequestAcknowledgement: (name: string) => content("Your OneFarmTech buyer-account request", [
    `Hello ${name},`, "We received your buyer-account request. The team will review it and contact you with the next step.", "OneFarmTech",
  ]),
  accountRequestAdmin: (name: string, organisation: string | null, url: string) => content("New buyer-account request", [
    `Contact: ${name}`, organisation ? `Organisation: ${organisation}` : null, `Review: ${url}/admin/buyer-account-requests`,
  ]),
  careerAdminEmail: (input: {
    name: string;
    email: string;
    phone: string;
    location: string;
    role: string;
    experience: string;
  }) => content(`Job application: ${input.role}`, [
    `Applicant: ${input.name}`,
    `Email: ${input.email}`,
    `Phone: ${input.phone}`,
    `Location: ${input.location}`,
    `Role: ${input.role}`,
    "",
    "Experience / suitability:",
    input.experience,
    "",
    "The applicant's CV is attached to this email.",
  ]),
  supplierAdminEmail: (input: {
    business: string;
    name: string;
    phone: string;
    email: string;
    location: string;
    products: string;
    capacity: string;
    relationship: string;
  }) => content(`Supplier or partner enquiry: ${input.business}`, [
    `Business: ${input.business}`,
    `Contact: ${input.name}`,
    `Email: ${input.email || "Not provided"}`,
    `Phone: ${input.phone}`,
    `Location: ${input.location}`,
    `Products: ${input.products}`,
    `Capacity: ${input.capacity || "Not provided"}`,
    `Relationship sought: ${input.relationship || "Not provided"}`,
  ]),
  buyerInvite: (name: string, code: string, url: string) => content("Your OneFarmTech buyer access code", [
    `Hello ${name},`, `Access code: ${code}`, `Sign in: ${url}/buyer-login`, "Keep this code private. It is linked to your approved buyer account.",
  ]),
  buyerAccountApproved: (name: string, url: string) => content("Your OneFarmTech buyer account is approved", [
    `Hello ${name},`,
    "Your OneFarmTech buyer account has been approved. You can now sign in any time to place orders, view receipts and track payments.",
    `Sign in: ${url}/buyer-login`,
    "Enter the email this account is registered with and we'll send you a one-time sign-in code -- no password to remember.",
    "OneFarmTech",
  ]),
  buyerLoginOtp: (name: string, otp: string) => content("Your OneFarmTech sign-in code", [
    `Hello ${name},`, `Your sign-in code is: ${otp}`, "This code expires in 10 minutes and can only be used once.", "If you did not request this code, you can ignore this email.", "OneFarmTech",
  ]),
  buyerLoginOtpStored: () => content("Your OneFarmTech sign-in code", [
    "A single-use buyer sign-in code was sent.", "The security code is intentionally not stored. Request a new code if another email is needed.", "OneFarmTech",
  ]),
  orderRequestAcknowledgement: (name: string) => content("Your OneFarmTech order request", [
    `Hello ${name},`, "We received your order request. The team will confirm availability, pricing, payment and fulfilment details.", "OneFarmTech",
  ]),
  orderRequestAdmin: (name: string, items: string, url: string) => content("New public order request", [
    `Buyer: ${name}`, `Items: ${items}`, `Review: ${url}/admin/order-requests`,
  ]),
  paymentRequest: (name: string, orderCode: string, amount: string, paymentUrl: string | null, url: string) => content(`Payment request for ${orderCode}`, [
    `Hello ${name},`, `Amount: ${amount}`, paymentUrl ? `Pay securely: ${paymentUrl}` : "The team will confirm payment instructions.", `View order: ${url}/buyer-account/orders`,
  ]),
  paymentConfirmation: (name: string, orderCode: string, amount: string, url: string) => content(`Payment received for ${orderCode}`, [
    `Hello ${name},`, `We confirmed your payment of ${amount}.`, `View payments: ${url}/buyer-account/payments`,
  ]),
  receiptIssued: (name: string, receiptCode: string, amount: string, url: string) => content(`Receipt ${receiptCode}`, [
    `Hello ${name},`, `Your receipt for ${amount} has been issued.`, `View receipt: ${url}/buyer-account`,
  ]),
  orderStatus: (name: string, orderCode: string, status: string, url: string) => content(`Order ${orderCode} update`, [
    `Hello ${name},`, `Your order status is now: ${status}.`, `View order: ${url}/buyer-account/orders`,
  ]),
  deliveryStatus: (name: string, status: string, url: string) => content("Delivery update", [
    `Hello ${name},`, `Your delivery status is now: ${status}.`, `View order: ${url}/buyer-account/orders`,
  ]),
};

export type TransactionalEmail = EmailContent;
