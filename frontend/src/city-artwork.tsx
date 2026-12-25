import { useState } from "react";
import type { City } from "./api";
import abbottabadSmall from "./assets/abbottabad-640.webp";
import abbottabadLarge from "./assets/abbottabad-1200.webp";
import attockSmall from "./assets/attock-640.webp";
import attockLarge from "./assets/attock-1200.webp";
import faisalabadSmall from "./assets/faisalabad-640.webp";
import faisalabadLarge from "./assets/faisalabad-1200.webp";
import islamabadSmall from "./assets/islamabad-640.webp";
import islamabadLarge from "./assets/islamabad-1200.webp";
import karachiSmall from "./assets/karachi-640.webp";
import karachiLarge from "./assets/karachi-1200.webp";
import lahoreSmall from "./assets/lahore-768.webp";
import lahoreLarge from "./assets/lahore-1440.webp";
import mansehraSmall from "./assets/mansehra-640.webp";
import mansehraLarge from "./assets/mansehra-1200.webp";
import rawalpindiSmall from "./assets/rawalpindi-640.webp";
import rawalpindiLarge from "./assets/rawalpindi-1200.webp";

type Print = {small: string; large: string; widths?: [number, number]};

// Exact catalogue identities keep the prints tied to the intended locality even on a fresh seed.
const prints = new Map<string, Print>([
  ["Khyber Pakhtunkhwa/Hazara Division/Abbottabad", {small: abbottabadSmall, large: abbottabadLarge}],
  ["Punjab/Rawalpindi Division/Attock", {small: attockSmall, large: attockLarge}],
  ["Punjab/Faisalabad Division/Faisalabad", {small: faisalabadSmall, large: faisalabadLarge}],
  ["Islamabad Capital Territory/Islamabad/Islamabad", {small: islamabadSmall, large: islamabadLarge}],
  ["Sindh/Karachi Division/Karachi", {small: karachiSmall, large: karachiLarge}],
  ["Punjab/Lahore Division/Lahore", {small: lahoreSmall, large: lahoreLarge, widths: [768, 1440]}],
  ["Khyber Pakhtunkhwa/Hazara Division/Mansehra", {small: mansehraSmall, large: mansehraLarge}],
  ["Punjab/Rawalpindi Division/Rawalpindi", {small: rawalpindiSmall, large: rawalpindiLarge}],
]);

function Engraving({cityId}: {cityId: number}) {
  const phase = (cityId % 113) * .61;
  const sun = 128 + (cityId * 73 % 360);
  const lineCount = 39 + cityId % 17;
  return <svg viewBox="0 0 600 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect width="600" height="320" fill="#ffe6b9" />
    <circle cx={sun} cy={104 + cityId % 31} r={65 + cityId % 25} fill="var(--color-accent)" />
    <g stroke="var(--color-ink)" fill="none">
      {Array.from({length: lineCount}, (_, index) => {
        const y = 105 + (index * 235 / lineCount);
        const left = 18 * Math.sin(index / 9 + phase);
        const right = 26 * Math.cos(index / 12 + phase);
        return <path key={index} d={`M-8 ${y + left} C150 ${y - 82 + right} 360 ${y + 69 + left} 610 ${y + right}`}
          strokeWidth={1 + index / 22} />;
      })}
    </g>
  </svg>;
}

function ArtworkFrame({cityId, print}: {cityId: number; print?: Print}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [smallWidth, largeWidth] = print?.widths ?? [640, 1200];
  return <figure className="monitor-artwork" aria-hidden="true" data-artwork={loaded ? "print" : "engraving"}>
    <Engraving cityId={cityId} />
    {print && !failed && <img src={print.small} srcSet={`${print.small} ${smallWidth}w, ${print.large} ${largeWidth}w`}
      sizes="(max-width: 720px) 90vw, (max-width: 1440px) 53vw, 765px" alt="" decoding="async"
      className={loaded ? "is-loaded" : undefined}
      onLoad={() => setLoaded(true)} onError={() => {setFailed(true); setLoaded(false);}} />}
    <figcaption>{loaded ? "City illustration" : "Decorative artwork"}</figcaption>
  </figure>;
}

export function CityArtwork({city, region, province}: {city: City; region?: string; province?: string}) {
  const identity = `${province}/${region}/${city.name}`;
  return <ArtworkFrame key={`${city.id}/${identity}`} cityId={city.id} print={prints.get(identity)} />;
}
