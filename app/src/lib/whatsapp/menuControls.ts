import {sendWhatsAppButtonsMessage, sendWhatsAppTextMessage} from "./provider";

export const mainMenuButton = {id: "menu_home", title: "Main menu"};
export const basketButton = {id: "cart_view", title: "View basket"};
export const supportButton = {id: "menu_support", title: "Talk to support"};
export const trackButton = {id: "menu_track", title: "Track my order"};
export const browseButton = {id: "menu_browse", title: "Browse & Order"};
export const orderInChatButton = browseButton;

export async function sendMainMenu(to: string, body?: string, hasBasket = false) {
  await sendWithMenuButtons(to, body || "Welcome to OneFarmTech 🌱\n\nTap Browse & Order to pick everything in one go, or just type what you need, like “2 baskets tomatoes, 1 crate eggs”. You can also ask me about prices, delivery or payment.", [
    browseButton,
    hasBasket ? {id: "shop_view", title: "View existing basket"} : trackButton,
    supportButton,
  ]);
}

export async function sendWithMenuButtons(to: string, body: string, buttons = [mainMenuButton]) {
  if (body.length > 1024) {
    await sendWhatsAppTextMessage({to, body});
    await sendWhatsAppButtonsMessage({to, body: "What would you like to do next?", buttons});
    return;
  }
  await sendWhatsAppButtonsMessage({to, body, buttons});
}
