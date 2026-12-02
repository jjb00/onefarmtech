import Link from "next/link";
import BrandMark from "@/components/BrandMark";
import PublicImageCollage from "@/components/PublicImageCollage";
import PublicMobileMenu from "@/components/PublicMobileMenu";
import PublicFooter from "@/components/PublicFooter";
import HeroRotatingBadge from "@/components/HeroRotatingBadge";
import GroupBuyCountdown from "@/components/GroupBuyCountdown";
import {buildWhatsAppLink} from "@/lib/whatsapp";
import {prisma} from "@/lib/prisma";
import {publicPageMetadata} from "@/lib/publicSeo";
import {nextGroupBuyOpenTime, groupBuyWindowProgress} from "@/lib/groupBuySchedule";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function getOpenGroupBuyDeadline() {
  try {
    const groupBuy = await prisma.groupBuy.findFirst({
      where: {
        status: {in: ["Open", "Minimum met", "Fully reserved"]},
        closingDate: {gt: new Date()},
      },
      orderBy: {closingDate: "asc"},
      select: {closingDate: true},
    });
    return groupBuy?.closingDate || null;
  } catch (error) {
    console.error("Homepage activity unavailable", {
      route: "/",
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

export const metadata = publicPageMetadata("/");

export default async function HomePage() {
  const groupBuyDeadline = await getOpenGroupBuyDeadline();
  const windowProgress = groupBuyDeadline ? groupBuyWindowProgress(groupBuyDeadline) : 0;

  return (
    <main className="min-h-screen bg-[#fbfff8] text-[#101712]">
      <section className="relative overflow-hidden bg-[radial-gradient(circle_at_18%_18%,rgba(242,184,75,0.22),transparent_30%),radial-gradient(circle_at_82%_14%,rgba(31,122,63,0.16),transparent_34%),linear-gradient(180deg,#fbfff8_0%,#f5faef_58%,#fbfff8_100%)]">
        <PublicImageCollage
          images={[
            {
              src: "/backgrounds/produce.webp",
              alt: "",
              className: "oft-float-slow left-[-120px] top-24 h-80 w-80 opacity-[0.46] blur-[0.2px] md:h-[28rem] md:w-[28rem]",
            },
            {
              src: "/backgrounds/trolley.webp",
              alt: "",
              className: "oft-float-delay right-[-150px] top-28 h-80 w-80 opacity-[0.48] md:h-[30rem] md:w-[30rem]",
            },
            {
              src: "/backgrounds/buyers.webp",
              alt: "",
              className: "oft-float-slow bottom-[-120px] left-[32%] hidden h-[28rem] w-[28rem] opacity-[0.46] lg:block",
            },
            {
              src: "/backgrounds/delivery.webp",
              alt: "",
              className: "oft-float-delay bottom-[-130px] right-[8%] hidden h-[24rem] w-[24rem] opacity-[0.44] xl:block",
            },
          ]}
        />
        <div className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-[#1f7a3f] via-[#F2B84B] to-[#1f7a3f]" />
        <div className="oft-orb-drift absolute right-[-140px] top-20 h-[22rem] w-[22rem] rounded-full bg-[#1f7a3f]/10 blur-3xl" />
        <div className="oft-orb-drift-delay absolute left-[-160px] bottom-[-180px] h-[24rem] w-[24rem] rounded-full bg-[#F2B84B]/20 blur-3xl" />
        <div className="absolute left-1/2 top-24 h-40 w-[44rem] -translate-x-1/2 rounded-full bg-white/55 blur-3xl" />

        <div className="relative mx-auto max-w-7xl px-6 py-8 lg:px-10 lg:py-12">
          <header className="flex items-center justify-between gap-6">
            <Link href="/" aria-label="Go to OneFarmTech homepage">
              <BrandMark />
            </Link>
            <nav className="hidden items-center gap-3 md:flex">
              <Link
                href="/products"
                className="rounded-full px-4 py-3 text-sm font-black text-[#101712] hover:bg-white/70"
              >
                Products
              </Link>
              <Link href="/exports" className="rounded-full px-4 py-3 text-sm font-black text-[#101712] hover:bg-white/70">
                Exports
              </Link>
              <Link
                href="/buyer-account-request"
                className="hidden rounded-full border border-[#101712]/10 bg-white px-5 py-3 text-sm font-black text-[#101712] shadow-sm hover:bg-[#f3f8ef] md:inline-flex"
              >
                Create buyer account
              </Link>
              <a
                href={buildWhatsAppLink(encodeURIComponent("Hello OneFarmTech, I want to place a fresh food order."))}
                className="hidden rounded-full bg-[#1f7a3f] px-5 py-3 text-sm font-black text-white shadow-sm hover:bg-[#155c2f] md:inline-flex"
              >
                Order on WhatsApp
              </a>
            </nav>
            <PublicMobileMenu />
          </header>

          <div className="grid gap-10 py-14 lg:grid-cols-[1fr_0.92fr] lg:items-center lg:py-20">
            <section>
              <div className="oft-fade-up inline-flex items-center gap-3 rounded-full border border-[#1f7a3f]/20 bg-white px-7 py-4 text-lg uppercase tracking-[0.15em] text-[#1f7a3f] shadow-lg backdrop-blur">
                <span className="h-3 w-3 shrink-0 rounded-full bg-[#F2B84B]" />
                <HeroRotatingBadge />
              </div>

              <h1 className="oft-fade-up-delay-1 mt-6 max-w-4xl text-5xl font-black tracking-tight text-[#101712] md:text-7xl">
                Fresh food supply for buyers who need{" "}
better prices, quality and reliability.
              </h1>

              <p className="oft-fade-up-delay-2 mt-6 max-w-2xl text-lg leading-8 text-[#1E2420]/75">
                Dependable supply, transparent pricing and reliable fulfilment for businesses and consumers
              </p>

              <div className="oft-fade-up-delay-3 mt-8 hidden flex-wrap items-center gap-3 md:flex">
                <a
                  href={buildWhatsAppLink(encodeURIComponent("Hi OneFarmTech, I'd like to place an order."))}
                  className="oft-button-pop rounded-full bg-[#1f7a3f] px-6 py-3 text-sm font-black text-white shadow-[0_16px_40px_rgba(31,122,63,0.22)] hover:bg-[#155c2f]"
                >
                  Order on WhatsApp
                </a>
                <Link
                  href="/buyer-account-request"
                  className="oft-button-pop rounded-full border border-[#1f7a3f]/15 bg-white px-6 py-3 text-sm font-black text-[#1f7a3f] shadow-sm hover:bg-[#f3f8ef]"
                >
                  Request buyer account
                </Link>
              </div>
              <Link href="/exports" className="mt-6 inline-flex min-h-11 items-center rounded-full border border-[#1f7a3f]/20 bg-white px-5 py-2 text-sm font-black text-[#1f7a3f] md:hidden">
                Explore farm exports
              </Link>

              <div className="oft-fade-up-delay-4 mt-10 grid max-w-2xl gap-3 sm:grid-cols-2">
                {[
                  "Restaurants, hotels and caterers",
                  "Food vendors and retailers",
                  "Homes and large households",
                  "Families, friends and neighbourhood groups",
                ].map((item) => (
                  <div
                    key={item}
                    className="oft-card-lift rounded-2xl border border-[#101712]/10 bg-white/90 px-4 py-3 text-sm font-bold shadow-sm backdrop-blur"
                  >
                    {item}
                  </div>
                ))}
              </div>
            </section>

            <section className="oft-fade-up-delay-3 oft-quiet-float rounded-[2rem] border border-[#101712]/10 bg-white/95 p-5 shadow-[0_18px_48px_rgba(16,23,18,0.10)] backdrop-blur">
              <div className="relative overflow-hidden rounded-[1.5rem] bg-[#101712] p-5 text-white">
                <div className="absolute right-[-80px] top-[-90px] h-56 w-56 rounded-full bg-[#1f7a3f]/35 blur-3xl" />
                <div className="absolute bottom-[-110px] left-[-90px] h-64 w-64 rounded-full bg-[#F2B84B]/20 blur-3xl" />
                <div className="relative">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-black uppercase tracking-[0.22em] text-[#F2B84B]">
                        Group buying
                      </p>
                      <h2 className="mt-2 text-3xl font-black">
                        {groupBuyDeadline
                          ? "This week’s group-buy window is open"
                          : "Next group-buy window opens Sunday"}
                      </h2>
                      <p className="mt-2 text-sm leading-6 text-white/60">
                        {groupBuyDeadline
                          ? "Join this week’s buy group before it closes."
                          : "The weekly window is currently closed. It runs Sunday 8pm to Thursday 10pm WAT, with delivery Friday and Saturday."}
                      </p>
                    </div>
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-[#1f7a3f] px-3 py-1 text-xs font-black text-white">
                      {groupBuyDeadline ? "Open" : "Closed"}
                    </span>
                  </div>

                  {groupBuyDeadline ? (
                    <div className="mt-7">
                      <GroupBuyCountdown targetIso={groupBuyDeadline.toISOString()} label="Closes in" />
                      <div className="mt-5">
                        <div className="flex items-center justify-between text-sm font-bold text-white/70">
                          <span>Time elapsed</span>
                          <span>{windowProgress}%</span>
                        </div>
                        <div className="mt-2 h-4 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
                          <div className="oft-progress-stripe h-full rounded-full bg-[#F2B84B]" style={{width: `${windowProgress}%`}} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-7 rounded-2xl border border-white/10 bg-white/5 p-5">
                      {/* The weekly open/close schedule runs on its own regardless of
                          whether a group buy has ever existed yet, so the countdown
                          to the next window is accurate and worth showing either way
                          -- it shouldn't disappear just because the database is empty. */}
                      <GroupBuyCountdown targetIso={nextGroupBuyOpenTime().toISOString()} label="Opens in" />
                      <p className="mt-3 text-sm leading-6 text-white/70">
                        Group buying works best when a few buyers combine an order — families, neighbours, offices, churches. Be the one who starts it.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 rounded-[1.5rem] border border-[#1f7a3f]/10 bg-[#f3f8ef] p-5 shadow-sm">
                <h3 className="text-xl font-black">Group buying works for more than businesses.</h3>
                <p className="mt-2 text-sm leading-7 text-[#1E2420]/70">
                  Families, friends, neighbours, offices, communities and food businesses
                  can combine demand for better bulk buying.
                </p>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <a
                  href={buildWhatsAppLink(encodeURIComponent("Hello OneFarmTech, I want to join or create a group buy."))}
                  className="oft-button-pop inline-flex items-center justify-center rounded-full bg-[#F2B84B] px-6 py-3 text-sm font-black text-[#101712] shadow-[0_18px_44px_rgba(242,184,75,0.32)] hover:bg-[#e4a833]"
                >
                  {groupBuyDeadline ? "Join group buying" : "Ask about group buying"}
                </a>
                <Link
                  href="/order"
                  className="inline-flex items-center justify-center rounded-full border border-[#101712]/10 bg-white px-5 py-3 text-sm font-black text-[#1f7a3f] shadow-sm hover:bg-[#fbfff8]"
                >
                  Start an order
                </Link>
              </div>

              <Link
                href="/group-buy-request"
                className="mt-3 inline-flex items-center gap-1 text-sm font-black text-[#1f7a3f] hover:underline"
              >
                Or propose a group buy for your street, office or business →
              </Link>
            </section>
          </div>
        </div>
      </section>

      <section id="exports" aria-labelledby="export-heading" className="mx-auto max-w-7xl scroll-mt-5 px-6 pb-14 lg:px-10">
        <div className="grid gap-6 rounded-[2rem] bg-[#123722] p-7 text-white sm:p-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-[#f2c975]">OneFarmTech Export Desk</p>
            <h2 id="export-heading" className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">Farm exports for bulk buyers</h2>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[#dcebdd]">
              We connect Nigerian farmers with international bulk buyers. Request an export quote or apply to supply.
            </p>
          </div>
          <Link href="/exports" className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#e6bb63] px-6 py-3 text-sm font-black text-[#102918] hover:bg-[#f1ca7f]">
            Explore the Export Desk
          </Link>
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
