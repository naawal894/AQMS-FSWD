import type { ReactNode } from "react";
import { BrandMark } from "./brand";
import lahoreCompact from "./assets/lahore-768.webp";
import lahoreWide from "./assets/lahore-1440.webp";
import "./auth.css";

export function AuthLayout({title, description, children}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return <main className="citizen-shell auth-layout">
    <figure className="auth-poster">
      <img src={lahoreCompact} srcSet={`${lahoreCompact} 768w, ${lahoreWide} 1440w`}
        sizes="(max-width: 720px) 100vw, 55vw" alt="" />
      <figcaption>
        <span className="auth-location">Lahore, Punjab</span>
        <p>The air we <em>share.</em></p>
      </figcaption>
    </figure>
    <div className="auth-entry">
      <div className="citizen-brand auth-brand"><BrandMark />AQMS</div>
      <div className="auth-content">
        <h1>{title}</h1>
        {description && <p className="auth-description">{description}</p>}
        {children}
      </div>
    </div>
  </main>;
}
