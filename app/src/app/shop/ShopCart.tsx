"use client";

import {useEffect, useState, type FormEvent} from "react";
import {maxShopLines, maxShopQuantity, shopNaira, shopSubtotal, type ShopLine, type ShopPickup, type ShopProduct} from "@/lib/shopCart";
import {retailChatUrl, supportChatUrl} from "@/lib/shopLinks";
import {deliveryRangeText} from "@/lib/deliveryOptions";

const primary = "inline-flex min-h-12 items-center justify-center rounded-xl bg-[#185a34] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#114326] disabled:opacity-50";
const inputClass = "mt-1 block min-h-11 w-full rounded-lg border border-[#a9b8aa] bg-white px-3 py-2";
const step = "flex h-11 w-11 items-center justify-center rounded-lg bg-[#eef5eb] text-xl font-bold text-[#185a34] hover:bg-[#dfecdb] disabled:opacity-40";
const displayName = (item: ShopProduct) => item.grade && item.grade !== "Standard" ? `${item.name} (${item.grade})` : item.name;
const category = (item: ShopProduct) => item.category.trim() || "Other";

type Payment = {reference: string; amount: number; paid: boolean; closed: boolean; paymentUrl: string | null; retry: boolean};

export default function ShopCart({products, token, initialReference, initialPayment, accessKey, seedQuantities, pickups = [], paymentAvailable = false, notice}: {
  products: ShopProduct[]; token?: string; initialReference: string | null; initialPayment?: Payment | null; accessKey?: string;
  seedQuantities?: Record<string, number>; pickups?: ShopPickup[]; paymentAvailable?: boolean; notice?: string;
}) {
  const [catalogue, setCatalogue] = useState(products);
  const [quantities, setQuantities] = useState<Record<string, number>>(seedQuantities || {});
  const [active, setActive] = useState("");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [delivery, setDelivery] = useState<"Delivery" | "Pickup">(pickups.length ? "Pickup" : "Delivery");
  const [area, setArea] = useState("");
  // Pre-select the cheapest collection point so choosing one is optional, not a required extra step.
  const [pickupId, setPickupId] = useState([...pickups].sort((a, b) => a.fee - b.fee)[0]?.id ?? "");
  const [cartInView, setCartInView] = useState(false);
  const [email, setEmail] = useState("");
  const [payment, setPayment] = useState(initialPayment);
  const [reference, setReference] = useState(initialReference);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [ready, setReady] = useState(false);
  const storageKey = `onefarm-shop-cart:${accessKey || "public"}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(storageKey) || "null");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        setQuantities(Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= maxShopQuantity).slice(0, maxShopLines)) as Record<string, number>);
      }
    } catch {}
    setReady(true);
  }, [storageKey]);
  useEffect(() => {
    if (!ready) return;
    try {
      if (reference || payment) window.sessionStorage.removeItem(storageKey);
      else window.sessionStorage.setItem(storageKey, JSON.stringify(quantities));
    } catch {}
  }, [ready, quantities, reference, payment, storageKey]);

  const categories = [...new Set(catalogue.map(category))].sort((a, b) => a.localeCompare(b));
  const lines: ShopLine[] = catalogue.filter(item => quantities[item.id] > 0).map(item => ({...item, quantity: quantities[item.id]}));
  const visible = catalogue.filter(item =>
    (!active || category(item) === active) && `${displayName(item)} ${category(item)}`.toLowerCase().includes(query.trim().toLowerCase()));
  const count = lines.reduce((n, item) => n + item.quantity, 0);
  const subtotal = shopSubtotal(lines);
  const quote = lines.some(item => item.unitPrice === null);
  // Online payment only when Paystack is live and every price is confirmed; otherwise the
  // order is placed and the team sends the payment link on WhatsApp. For delivery, the items
  // are paid now and a delivery partner is chosen on WhatsApp afterwards.
  const canPay = !quote && paymentAvailable;
  const pickup = pickups.find(item => item.id === pickupId);
  const totalText = quote && subtotal === 0 ? "To confirm" : shopNaira.format(subtotal);
  const readyToPay = canPay && (delivery === "Delivery" || Boolean(pickup));
  const payTotal = readyToPay ? shopNaira.format(subtotal + (delivery === "Pickup" && pickup ? pickup.fee : 0)) : "";
  const hasCart = lines.length > 0;
  const showCart = !payment && !reference;
  useEffect(() => {
    const target = document.getElementById("cart");
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), {threshold: 0.15});
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasCart, showCart]);

  function adjust(id: string, delta: number) {
    setQuantities(previous => {
      const value = (previous[id] || 0) + delta;
      if (value < 0 || value > maxShopQuantity || (delta > 0 && !previous[id] &&
        catalogue.filter(item => previous[item.id] > 0).length >= maxShopLines)) return previous;
      if (value) return {...previous, [id]: value};
      const next = {...previous};
      delete next[id];
      return next;
    });
  }

  async function place(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || (!lines.length && !payment?.retry) || sending) return;
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/shop/order", {
        method: "POST",
        headers: {"Content-Type": "application/json", Authorization: `Bearer ${token}`},
        body: JSON.stringify({name, delivery, area, cart: lines, email, pickupId, pickupFee: pickup?.fee, payNow: canPay}),
      });
      const result = await response.json();
      if (response.ok && result.payment) {
        setPayment(result.payment);
        window.scrollTo(0, 0);
        if (result.payment.paymentUrl) window.location.assign(result.payment.paymentUrl);
      } else if (response.ok && result.reference) {
        setReference(result.reference);
        setQuantities({});
        window.scrollTo(0, 0);
      } else {
        if (response.status === 409 && Array.isArray(result.products)) {
          const latest = result.products as ShopProduct[];
          const available = new Set(latest.map(item => item.id));
          const removed = lines.filter(item => !available.has(item.id)).map(displayName);
          setCatalogue(latest);
          setActive("");
          setQuantities(Object.fromEntries(Object.entries(quantities).filter(([id]) => available.has(id))));
          setError(removed.length ? `No longer available: ${removed.join(", ")}. Review the updated cart.` : result.error);
        } else {
          setError(result.error || "We couldn’t confirm your order. Please try again.");
        }
      }
    } catch {
      setError("We couldn’t confirm your order. Your cart is still here. Please try again.");
    } finally {
      setSending(false);
    }
  }

  if (payment) return (
    <section className="mt-6 max-w-xl rounded-2xl border border-[#dce6dc] bg-white p-6" aria-live="polite">
      <h2 className="text-2xl font-bold">{payment.closed ? "Checkout closed" : payment.paid ? "Payment received" : "Complete your payment"}</h2>
      <p className="mt-2">{shopNaira.format(payment.amount)} · <strong>{payment.reference}</strong></p>
      {payment.paymentUrl && <a href={payment.paymentUrl} className={`${primary} mt-5`}>Pay with Paystack</a>}
      {!payment.paid && !payment.closed && !payment.paymentUrl && <p className="mt-3 text-sm">No payment link yet. {payment.retry ? "Try opening Paystack again." : "Reload in a moment to check for the link."}</p>}
      {error && <p className="mt-3 text-sm text-[#8a2b21]" role="alert">{error}</p>}
      {payment.retry && <form onSubmit={place} className="mt-4 space-y-3">
        <label className="block text-sm font-semibold">Email for payment receipt<input type="email" className={inputClass} autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
        <button type="submit" className={primary} disabled={sending}>{sending ? "Opening…" : "Try Paystack again"}</button>
      </form>}
      <a href={supportChatUrl} className="mt-5 block text-sm font-semibold text-[#185a34] underline">Get help on WhatsApp</a>
    </section>
  );

  if (reference) return (
    <section className="mt-6 max-w-xl rounded-2xl border border-[#dce6dc] bg-white p-6" aria-live="polite">
      <h2 className="text-2xl font-bold">Order received ✓</h2>
      <p className="mt-2">Reference: <strong>{reference}</strong></p>
      <p className="mt-3 text-[#48594d]">We’ll confirm availability and your final total, then send your payment link here on WhatsApp. Nothing has been charged yet.</p>
      <a href={retailChatUrl} className={`${primary} mt-5`}>Back to WhatsApp</a>
    </section>
  );

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start">
      <section id="products" aria-label="Products" className="min-w-0 scroll-mt-4">
        {notice && <p role="status" className="mb-4 rounded-lg bg-white p-3 text-sm">{notice}</p>}
        <label className="block text-sm font-semibold">Search products
          <input type="search" className={inputClass} value={query} onChange={event => setQuery(event.target.value)} placeholder="Try tomatoes or rice" />
        </label>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-2" aria-label="Filter products by category">
          {["", ...categories].map(item => <button key={item} type="button" aria-pressed={active === item}
            onClick={() => setActive(item)} className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ${active === item ? "border-[#185a34] bg-[#185a34] text-white" : "border-[#a9b8aa] bg-white"}`}>
            {item || "All products"}
          </button>)}
        </div>
        {visible.length ? (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {visible.map(item => {
              const quantity = quantities[item.id] || 0;
              return <li key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#dce6dc] bg-white p-3 sm:p-4">
                <div className="min-w-0">
                  <div className="text-xs text-[#526758]">{category(item)}</div>
                  <h2 className="mt-0.5 font-bold">{displayName(item)}</h2>
                  <p className="mt-1 text-sm text-[#48594d]">{item.unitPrice === null ? "Price to confirm" : shopNaira.format(item.unitPrice)} / {item.unit}</p>
                </div>
                {quantity ? <div className="flex shrink-0 items-center gap-1" aria-label={`Quantity of ${displayName(item)}`}>
                  <button type="button" className={step} disabled={sending} aria-label={`Remove one ${displayName(item)}`} onClick={() => adjust(item.id, -1)}>−</button>
                  <span className="min-w-5 text-center text-sm tabular-nums">{quantity}</span>
                  <button type="button" className={step} disabled={sending || quantity >= maxShopQuantity} aria-label={`Add one ${displayName(item)}`} onClick={() => adjust(item.id, 1)}>+</button>
                </div> : <button type="button" className={step} disabled={sending || lines.length >= maxShopLines} aria-label={`Add ${displayName(item)}`} onClick={() => adjust(item.id, 1)}>+</button>}
              </li>;
            })}
          </ul>
        ) : <p className="mt-5 rounded-xl bg-white p-4 text-[#48594d]">{catalogue.length ? "No products match your search." : "No products are available right now."}</p>}
      </section>
      <section id="cart" aria-labelledby="cart-title" className="scroll-mt-4 rounded-2xl border border-[#dce6dc] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cart-title" className="text-xl font-bold">Your cart {count ? `(${count})` : ""}</h2>
          <a href="#products" className="text-sm font-semibold text-[#185a34] underline">Keep shopping</a>
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg bg-[#fff2ed] p-3 text-sm text-[#8a2b21]">{error}</p>}
        {!lines.length ? <p className="mt-3 text-sm text-[#48594d]">Add products to get started.</p> : <>
          <ul className="mt-3 space-y-2 text-sm">
            {lines.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[#e9eee8] pb-2">
              <div className="min-w-24 flex-1"><span>{displayName(item)} <span className="text-[#48594d]">({item.unit})</span></span>
                <strong className="block">{item.unitPrice === null ? "To confirm" : shopNaira.format(item.unitPrice * item.quantity)}</strong>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className={step} disabled={sending} aria-label={`Remove one ${displayName(item)} from cart`} onClick={() => adjust(item.id, -1)}>−</button>
                <span className="min-w-5 text-center tabular-nums">{item.quantity}</span>
                <button type="button" className={step} disabled={sending || item.quantity >= maxShopQuantity} aria-label={`Add one ${displayName(item)} in cart`} onClick={() => adjust(item.id, 1)}>+</button>
              </div>
            </li>)}
          </ul>
          <div className="mt-4 flex justify-between gap-2 text-base font-bold"><span>{quote ? "Priced items subtotal" : "Items subtotal"}</span><span>{totalText}</span></div>
          {quote && <p className="mt-2 text-xs text-[#48594d]">Some prices still need confirmation.</p>}
          {!token ? <a className={`${primary} mt-4 w-full`} href={retailChatUrl}>Get order link on WhatsApp</a> : (
            <form onSubmit={place} className="mt-4 space-y-3">
              <label className="block text-sm font-semibold">Your name<input className={inputClass} autoComplete="name" required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
              <fieldset>
                <legend className="text-sm font-semibold">Delivery or pickup?</legend>
                <div className="mt-1 flex gap-5 text-sm">
                  {(["Delivery", "Pickup"] as const).map(option => <label key={option} className="flex min-h-10 items-center gap-2"><input type="radio" name="delivery" checked={delivery === option} onChange={() => setDelivery(option)} />{option === "Pickup" ? "Pick up · free at our office" : "Delivery partner"}</label>)}
                </div>
              </fieldset>
              {delivery === "Delivery" && <>
                <label className="block text-sm font-semibold">Delivery address (area and city)<input className={inputClass} required maxLength={150} placeholder="e.g. Lekki Phase 1, Lagos" value={area} onChange={event => setArea(event.target.value)} /></label>
                <p className="rounded-lg bg-[#eef5eb] p-3 text-xs leading-5 text-[#2b4a35]">Delivery partners typically charge <strong>{deliveryRangeText()}</strong> depending on distance. It isn’t included in what you pay now. After checkout we’ll show you the partner options on WhatsApp. Prefer to save? Pick up from our office for free.</p>
              </>}
              {delivery === "Pickup" && pickups.length > 0 && <label className="block text-sm font-semibold">Pickup location
                <select className={inputClass} required value={pickupId} onChange={event => setPickupId(event.target.value)}>
                  {pickups.map(item => <option key={item.id} value={item.id}>{item.name} · {item.area} · {item.fee ? shopNaira.format(item.fee) : "Free"}</option>)}
                </select></label>}
              {readyToPay && <>
                <label className="block text-sm font-semibold">Email for your payment receipt<input type="email" className={inputClass} autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
                <div className="flex justify-between gap-2 font-bold"><span>{delivery === "Delivery" ? "Items total to pay" : "Total to pay"}</span><span>{payTotal}</span></div>
              </>}
              <button type="submit" className={`${primary} w-full`} disabled={sending}>
                {sending ? (canPay ? "Opening Paystack…" : "Placing order…") : readyToPay ? `Pay ${payTotal} with Paystack` : "Place order"}
              </button>
              <p className="text-center text-xs text-[#48594d]">{readyToPay
                ? delivery === "Delivery" ? "You’ll pay securely on Paystack, then choose your delivery partner on WhatsApp."
                  : "You’ll pay securely on Paystack. Your order is confirmed on WhatsApp."
                : "We’ll confirm your total, then send your payment link on WhatsApp. Nothing is charged yet."}</p>
            </form>
          )}
        </>}
      </section>
      {Boolean(count) && !cartInView && <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[#dce6dc] bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
        <a href="#cart" className={`${primary} w-full gap-4`}><span className="mr-auto">View cart ({count})</span><span>{payTotal || totalText}</span></a>
      </div>}
    </div>
  );
}
