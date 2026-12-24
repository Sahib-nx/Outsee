import Link from "next/link";
import { redirect } from "next/navigation";
import { Libre_Bodoni, Poppins } from "next/font/google";
import { ArrowRight, Compass, Mountain, ShieldCheck, Users } from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { GoogleAuthButton } from "@/features/auth/components/google-auth-button";
import { LandingHeroImage } from "@/features/landing/components/landing-hero-image";
import { isSupabaseConfigured } from "@/lib/env";
import { getCurrentUser } from "@/lib/supabase/server";

const bodoni = Libre_Bodoni({
  subsets: ["latin"],
  weight: "700",
  variable: "--font-bodoni",
  display: "swap",
});

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-poppins",
  display: "swap",
});

const HIGHLIGHTS = [
  {
    icon: Users,
    title: "Private crews & invites",
    description:
      "Create dedicated groups for friends, family, or weekend regulars with role-based access and safe invitations.",
    tone: "sage",
  },
  {
    icon: Mountain,
    title: "Outings made simple",
    description:
      "Spin up treks, picnics, camping trips, road trips, or cycling rides with clear dates, destinations, and RSVPs.",
    tone: "slate",
  },
  {
    icon: ShieldCheck,
    title: "Built fast & private",
    description:
      "Mobile-first Progressive Web App backed by row-level security so private groups stay strictly yours.",
    tone: "sage",
  },
] as const;

const CTA_CLASS =
  "inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-[10px] px-6 py-2 text-sm font-medium leading-5 tracking-[0.1px] transition-colors duration-[120ms] ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lnd-primary md:w-auto";

const LINK_CLASS =
  "rounded-[6px] transition-colors duration-[120ms] ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lnd-primary";

export default async function LandingPage() {
  const user = await getCurrentUser();
  if (user) {
    redirect("/dashboard");
  }

  const configured = isSupabaseConfigured();

  return (
    <div
      className={`${bodoni.variable} ${poppins.variable} landing-root flex min-h-dvh flex-col bg-lnd-surface font-lnd-body text-lnd-on`}
    >
      <header className="sticky top-0 z-30 border-b border-lnd-outline-variant bg-lnd-surface/95">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-2 sm:gap-4 max-[359px]:gap-1 md:px-6 md:py-4 xl:max-w-6xl">
          <Link
            href="/"
            aria-label="Outsee home"
            className={`${LINK_CLASS} inline-flex shrink-0 items-center gap-2`}
          >
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-lnd-cta text-lnd-cta-fg">
              <Mountain className="h-[18px] w-[18px]" strokeWidth={2.25} aria-hidden="true" />
            </span>
            <span className="text-base leading-6 font-semibold text-lnd-on">Outsee</span>
          </Link>

          <nav
            className="flex shrink-0 items-center gap-1 max-[359px]:gap-0.5 sm:gap-4"
            aria-label="Primary"
          >
            <ThemeToggle
              className="h-9 w-9 rounded-[10px] text-lnd-on-variant hover:bg-lnd-surface-container hover:text-lnd-on sm:h-10 sm:w-10"
              iconClassName="h-5 w-5"
            />
            <Link
              href="/auth/sign-in"
              className={`${LINK_CLASS} inline-flex min-h-9 shrink-0 items-center px-1 text-sm leading-5 font-medium tracking-[0.1px] text-lnd-on-variant hover:text-lnd-on sm:min-h-10 sm:px-2`}
            >
              Sign in
            </Link>
            <Link
              href="/auth/sign-up"
              className={`${LINK_CLASS} inline-flex min-h-9 shrink-0 items-center justify-center rounded-[10px] bg-lnd-cta px-4 py-2 text-sm leading-5 font-medium tracking-[0.1px] text-lnd-cta-fg transition-colors duration-[120ms] ease-out max-[359px]:px-3 hover:bg-lnd-cta-hover sm:px-6`}
            >
              Get started
            </Link>
          </nav>
        </div>
      </header>

      <main id="top" className="flex flex-1 flex-col">
        <section className="relative flex overflow-hidden border-b border-lnd-outline-variant bg-lnd-surface pt-44 pb-8 md:min-h-[480px] md:items-center md:py-16 xl:py-24">
          <LandingHeroImage />
          <div aria-hidden="true" className="landing-scrim-mobile absolute inset-0 md:hidden" />
          <div aria-hidden="true" className="landing-scrim-x absolute inset-0 hidden md:block" />
          <div aria-hidden="true" className="landing-scrim-y absolute inset-0 hidden md:block" />

          <div className="relative z-10 mx-auto flex w-full max-w-4xl flex-col items-start gap-4 px-4 md:gap-6 md:px-6 xl:max-w-6xl">
            <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-lnd-outline-variant bg-lnd-soft px-4 py-1 text-lnd-on-variant">
              <Compass className="h-4 w-4 shrink-0 text-lnd-primary" aria-hidden="true" />
              <span className="text-xs leading-4 font-medium tracking-[0.2px]">
                Plan outings without the group-chat chaos
              </span>
            </span>

            <div className="flex max-w-md flex-col gap-2 md:gap-4 xl:max-w-2xl">
              <h1 className="font-lnd-display text-[32px] leading-9 font-bold tracking-[-0.5px] text-balance text-lnd-on md:text-[48px] md:leading-[54px] md:tracking-[-1px] xl:text-[64px] xl:leading-[68px] xl:tracking-[-1.5px]">
                Get out there with your people.
              </h1>
              <p className="max-w-prose text-sm leading-[22px] text-pretty text-lnd-on-variant md:text-lg md:leading-7">
                Outsee keeps your adventure groups, upcoming treks, camping weekends, and casual
                picnics in one crisp, fast place designed for phones first.
              </p>
            </div>

            <div className="flex w-full flex-col items-stretch gap-2 pt-1 md:w-auto md:flex-row md:flex-wrap md:items-center md:gap-4 md:pt-2">
              <Link
                href="/auth/sign-up"
                className={`${CTA_CLASS} bg-lnd-cta text-lnd-cta-fg hover:bg-lnd-cta-hover`}
              >
                Start planning
                <ArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
              </Link>

              <GoogleAuthButton
                disabled={!configured}
                wrapperClassName="w-full md:w-auto"
                className="h-auto min-h-10 w-full rounded-[10px] border-lnd-outline-variant bg-lnd-google px-6 py-2 text-sm leading-5 font-medium tracking-[0.1px] text-lnd-on hover:border-lnd-outline-variant hover:bg-lnd-google-hover md:w-auto"
              />

              <Link
                href="/auth/sign-in"
                className={`${CTA_CLASS} rounded-[10px] border border-lnd-outline-variant bg-lnd-soft text-lnd-on hover:bg-lnd-soft-hover`}
              >
                Sign in to your crew
              </Link>
            </div>
          </div>
        </section>

        <section
          aria-label="Core capabilities"
          className="w-full px-4 py-8 md:mx-auto md:max-w-4xl md:px-6 xl:max-w-6xl xl:py-16"
        >
          <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-3">
            {HIGHLIGHTS.map(({ icon: Icon, title, description, tone }, index) => {
              const isFeatured = index === HIGHLIGHTS.length - 1;
              return (
                <article
                  key={title}
                  className={`landing-card ${
                    tone === "slate" ? "landing-card-slate" : ""
                  } flex h-full flex-col gap-2 rounded-2xl border border-lnd-outline-variant p-4 md:gap-4 md:p-6 ${
                    isFeatured
                      ? "md:col-span-2 md:flex-row md:items-center xl:col-span-1 xl:flex-col xl:items-stretch"
                      : ""
                  }`}
                >
                  <div
                    className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-lnd-outline-variant ${
                      tone === "slate"
                        ? "bg-lnd-tertiary-container text-lnd-on-tertiary-container"
                        : "bg-lnd-secondary-container text-lnd-on-secondary-container"
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className={`flex flex-col ${isFeatured ? "gap-1 xl:gap-0" : ""}`}>
                    <header>
                      <h2 className="text-base leading-6 font-semibold text-lnd-on">{title}</h2>
                    </header>
                    <p
                      className={`text-sm leading-[22px] text-pretty text-lnd-on-variant ${
                        isFeatured ? "md:max-w-prose xl:mt-4 xl:max-w-none" : "mt-1.5"
                      }`}
                    >
                      {description}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-lnd-outline-variant">
        <div className="mx-auto max-w-4xl px-4 py-6 text-center md:px-6 xl:max-w-6xl">
          <span className="text-xs leading-4 font-medium tracking-[0.2px] text-lnd-on-variant">
            Outsee · Phase 1 Foundation · Built for speed, privacy, and real adventures.
          </span>
        </div>
      </footer>
    </div>
  );
}
