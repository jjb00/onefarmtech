import Link from "next/link";
import BrandMark from "@/components/BrandMark";
import {readShopAccess} from "@/lib/shopAccess";
import {priorShopOrder, shopProducts} from "@/lib/shopOrders";
import {liveShopPayments, shopPaymentStatus, shopPickupLocations} from "@/lib/shopPaystack";
import {getOrderSession} from "@/lib/whatsapp/orderSession";
import {maxShopLines, maxShopQuantity} from "@/lib/shopCart";
import {retailChatUrl, supportChatUrl} from "@/lib/shopLinks";
import ShopCart from "./ShopCart";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = {title: "Browse & Order | OneFarmTech", robots: {index: false, follow: false}, referrer: "no-referrer"};

export default async function ShopPage({searchParams}: {searchParams: Promise<{access?: string}>}) {
  const {access} = await searchParams;
  const session = readShopAccess(access);
  let products: Awaited<ReturnType<typeof shopProducts>> = [];
  let reference: string | null = null;
  let unavailable = false;
  let staleBasket = false;
  let payment: Awaited<ReturnType<typeof shopPaymentStatus>> = null;
  let pickups: Awaited<ReturnType<typeof shopPickupLocations>> = [];
  const quantities: Record<string, number> = {};
  const removed: string[] = [];
  try {
    if (session) [reference, payment] = await Promise.all([priorShopOrder(session), shopPaymentStatus(session)]);
    if (!reference && !payment) {
      [products, pickups] = await Promise.all([shopProducts(), session ? shopPickupLocations() : Promise.resolve([])]);
      if (session?.basket) {
        const previous = await getOrderSession(session.phone);
        staleBasket = !previous || previous.id !== session.basket.id || previous.updatedAt.getTime() !== session.basket.version;
        if (previous && !staleBasket) {
          for (const row of previous.cart) {
            const product = products.find(item => item.id === row.productId && item.unit === row.unit && (!row.grade || item.grade === row.grade));
            if (product && Object.keys(quantities).length < maxShopLines &&
                Number.isSafeInteger(row.quantity) && row.quantity > 0 && row.quantity <= maxShopQuantity) quantities[product.id] = row.quantity;
            else removed.push(row.name);
          }
        }
      }
    }
  } catch {
    unavailable = true;
  }
  return (
    <main className="min-h-screen bg-[#f5f8f2] text-[#16251b]">
      <header className="border-b border-[#dce6dc] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <Link href="/" aria-label="OneFarmTech home"><BrandMark /></Link>
          <a className="rounded-full px-3 py-2 text-sm font-semibold text-[#24663b] underline-offset-4 hover:underline" href={supportChatUrl}>WhatsApp help</a>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-4 pb-28 pt-7 sm:px-8 sm:pt-10">
        <h1 className="text-3xl font-black tracking-tight sm:text-5xl">Browse &amp; Order</h1>
        <p className="mt-2 text-sm text-[#48594d] sm:text-base">Add several products to one cart and see your total.</p>
        {unavailable ? (
          <p className="mt-7 rounded-xl bg-white p-5" role="status">The shop is temporarily unavailable. <a href={supportChatUrl} className="font-bold underline">Contact us on WhatsApp</a>.</p>
        ) : staleBasket ? (
          <p className="mt-7 rounded-xl bg-white p-5" role="status">Your WhatsApp basket changed or expired. <a href={retailChatUrl} className="font-bold underline">Get a new shop link on WhatsApp</a>.</p>
        ) : (
          <ShopCart products={products} token={session ? access : undefined} initialReference={reference} initialPayment={payment}
            accessKey={session?.linkId} seedQuantities={quantities} pickups={pickups} paymentAvailable={liveShopPayments()}
            notice={removed.length ? `Review your cart. These items could not be carried over: ${removed.join(", ")}.`
              : session?.basket && !reference && !payment ? "Your WhatsApp basket is here. Review the current prices before you continue." : undefined} />
        )}
      </div>
    </main>
  );
}
