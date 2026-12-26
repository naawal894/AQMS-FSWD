import { useId, useRef } from "react";
import type { MouseEventHandler, ReactNode } from "react";
import { BrandMark } from "./brand";

type PortalHeaderProps = {
  homeHref: string;
  onHome: MouseEventHandler<HTMLAnchorElement>;
  accountName: string;
  onSignOut: () => void;
  navigationLabel: string;
  menuOpen: boolean;
  onMenuChange: (open: boolean) => void;
  scope: string;
  primaryNav: ReactNode;
  secondaryNav: ReactNode;
};

export function PortalHeader({
  homeHref, onHome, accountName, onSignOut, navigationLabel, menuOpen, onMenuChange, scope, primaryNav, secondaryNav,
}: PortalHeaderProps) {
  const navigationId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);

  return <header className="portal-header">
    <div className="citizen-topbar">
      <div className="portal-identity">
        <a href={homeHref} className="citizen-brand" onClick={onHome}><BrandMark />AQMS</a>
        <span className="portal-scope">{scope}</span>
      </div>
      <div className="citizen-session">
        <span>{accountName}</span>
        <button type="button" className="secondary" onClick={onSignOut}>Sign out</button>
        <button type="button" className="secondary citizen-menu-button" ref={menuButton}
          aria-expanded={menuOpen} aria-controls={navigationId} onClick={() => onMenuChange(!menuOpen)}
          onKeyDown={event => { if (event.key === "Escape" && menuOpen) onMenuChange(false); }}>Menu</button>
      </div>
    </div>
    <nav id={navigationId} className="portal-nav" aria-label={navigationLabel} data-expanded={menuOpen}
      onKeyDown={event => {
        if (event.key !== "Escape" || !menuOpen) return;
        onMenuChange(false);
        menuButton.current?.focus();
      }}>
      <div className="portal-nav-inner">
        <ul aria-label="Monitoring">{primaryNav}</ul>
        <ul aria-label="Workspace" className="portal-nav-secondary">{secondaryNav}</ul>
      </div>
    </nav>
  </header>;
}
