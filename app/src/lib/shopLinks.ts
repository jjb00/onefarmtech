const businessWhatsApp = "https://wa.me/2348051161999";
const chatWith = (text: string) => `${businessWhatsApp}?text=${encodeURIComponent(text)}`;
export const retailChatUrl = chatWith("Browse & Order");
export const supportChatUrl = chatWith("Support");
export const exportChatUrl = chatWith("Export enquiry: I’m interested in Nigerian farm exports.");
