// First-run screens: shown while no account is saved, so clearing the app data brings them back.
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./components/atoms/Button";
import { HerculesMark } from "./components/atoms/HerculesMark";
import { Modal } from "./components/molecules/Modal";
import { DesktopAppActions, DesktopDataActions } from "./desktop-settings";
import { useThemePreference } from "./theme";
import overview from "./assets/walkthrough/overview.png";
import overviewDark from "./assets/walkthrough/overview-dark.png";
import accounts from "./assets/walkthrough/accounts.png";
import choose from "./assets/walkthrough/choose.png";
import password from "./assets/walkthrough/password.png";
import timeZone from "./assets/walkthrough/time-zone.png";

const steps = ["Choose terminal", "Verify account", "Set time zone", "Finish setup"];

const slides = [
  { image: accounts, title: "Open Settings → Accounts", detail: "Select Add account under your connected accounts.", alt: "Settings with Accounts expanded and the Add account button below the account list" },
  { image: choose, title: "Choose the MT5 terminal", detail: "Find the installation you want to use, then select the account if MT5 detects it.", alt: "Connect account drawer with the MT5 terminal picker" },
  { image: password, title: "Verify the account", detail: "Check the login and server, enter the password, then select Check password.", alt: "Account credentials in the drawer with the Check password button" },
  { image: timeZone, title: "Set the broker time zone and connect", detail: "Use an active symbol to read the broker clock or select the time zone yourself. Select Connect to import history.", alt: "Time zone fields and the Connect button in the drawer" },
];

function Brand() {
  return (
    <header className="setup-brand">
      <HerculesMark />
      Hercules Analytics
    </header>
  );
}

export function Welcome({ onStart }: { onStart: () => void }) {
  const theme = useThemePreference();
  const [desktopSettingsOpen, setDesktopSettingsOpen] = useState(false);
  return (
    <div className="setup-shell">
      <Brand />
      <main id="main-content" className="setup-welcome">
        <div className="setup-welcome-copy">
          <header className="setup-heading">
            <h1>Welcome to Hercules Analytics</h1>
            <p>Connect your MetaTrader 5 account to see your trading history and performance in one place.</p>
          </header>
          <div className="setup-action-row">
            <Button variant="primary" onClick={onStart}>Get started</Button>
            {"herculesDesktop" in window && <Button variant="quiet" onClick={() => setDesktopSettingsOpen(true)}>Data and updates</Button>}
          </div>
        </div>
        <picture className="setup-welcome-visual">
          {theme !== "light" && <source media={theme === "dark" ? "all" : "(prefers-color-scheme: dark)"} srcSet={overviewDark} />}
          <img src={overview} width={1280} height={860} alt="Example account overview with performance metrics and a cumulative P&L chart" className="rounded-xl border border-divider" />
        </picture>
      </main>
      {desktopSettingsOpen && <Modal label="Data and updates" size="sm" side onClose={() => setDesktopSettingsOpen(false)}>
        <div className="grid gap-8 p-8 pr-14">
          <h2 className="text-2xl font-bold">Data and updates</h2>
          <section className="grid gap-4" aria-labelledby="desktop-setup-data">
            <h3 id="desktop-setup-data" className="text-lg font-semibold">Data and backups</h3>
            <DesktopDataActions detailsInTooltips />
          </section>
          <section className="grid gap-4 border-t border-divider pt-6" aria-labelledby="desktop-setup-app">
            <h3 id="desktop-setup-app" className="text-lg font-semibold">Desktop app</h3>
            <DesktopAppActions detailsInTooltips />
          </section>
        </div>
      </Modal>}
    </div>
  );
}

/** `step` is 1 to 4; `done` ticks every step once the account is connected. */
export function SetupFrame({ step, done, title, subtitle, children }: {
  step: number; done?: boolean; title: string; subtitle: string; children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [title]); // the screen changes without a page load
  return (
    <div className="setup-shell">
      <Brand />
      <div className="setup-grid">
        <nav aria-label="Setup progress" className="setup-progress">
          <h2>Account setup</h2>
          <ol>
            {steps.map((label, index) => {
              const complete = done || index + 1 < step;
              const current = index + 1 === step;
              return (
                <li key={label} aria-current={current && !done ? "step" : undefined}
                  className={complete ? "setup-complete" : undefined}>
                  <span className="setup-node" aria-hidden="true">{complete ? <Check size={16} /> : index + 1}</span>
                  <span>{label}{complete && <span className="sr-only">, completed</span>}</span>
                </li>
              );
            })}
          </ol>
        </nav>
        <main id="main-content" className="setup-main">
          <header className="setup-heading">
            <h1 ref={heading} tabIndex={-1} className="outline-none">{title}</h1>
            <p>{subtitle}</p>
          </header>
          {children}
        </main>
      </div>
    </div>
  );
}

export function Walkthrough() {
  const [index, setIndex] = useState(0);
  const slide = slides[index];
  return (
    <section className="grid gap-3 border-t border-divider pt-[22px]" aria-roledescription="carousel" aria-labelledby="walkthrough-heading">
      <h2 id="walkthrough-heading" className="text-[22px] font-bold tracking-tight">Add another account later</h2>
      <figure className="grid gap-2.5">
        <div className="setup-preview">
          <img src={slide.image} alt={slide.alt} />
        </div>
        <figcaption className="grid gap-[3px] text-sm" aria-live="polite">
          <strong>{slide.title}</strong>
          <p className="text-muted">{slide.detail}</p>
        </figcaption>
      </figure>
      <div className="flex items-center gap-2">
        <Button className="size-10 justify-center p-0!" aria-label="Previous slide" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft size={18} aria-hidden="true" /></Button>
        <Button className="size-10 justify-center p-0!" aria-label="Next slide" disabled={index === slides.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={18} aria-hidden="true" /></Button>
        <output className="ml-auto text-[13px] font-semibold text-muted tabular-nums" aria-label="Screenshot position">{index + 1} of {slides.length}</output>
      </div>
    </section>
  );
}
