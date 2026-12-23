// Erzeugt App-Icons (Schild mit Häkchen) aus SVG.
import sharp from "sharp";
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="${pad ? 0 : 96}" fill="#0f2a4a"/>
<g transform="translate(256 262) scale(${pad ? 0.72 : 0.9}) translate(-256 -262)">
<path d="M256 70 L410 128 V250 C410 352 344 420 256 452 C168 420 102 352 102 250 V128 Z" fill="#1b3d66" stroke="#fff" stroke-width="22" stroke-linejoin="round"/>
<path d="M186 262 L238 314 L332 210" fill="none" stroke="#34c26b" stroke-width="38" stroke-linecap="round" stroke-linejoin="round"/>
</g></svg>`;
const out = "web/public/icons/";
await sharp(Buffer.from(svg(false))).resize(192).png().toFile(out + "icon-192.png");
await sharp(Buffer.from(svg(false))).resize(512).png().toFile(out + "icon-512.png");
await sharp(Buffer.from(svg(true))).resize(512).png().toFile(out + "icon-maskable-512.png");
await sharp(Buffer.from(svg(true))).resize(180).png().toFile(out + "apple-touch-icon.png");
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><path d="M48 8 L80 20 V46 C80 68 66 82 48 88 C30 82 16 68 16 46 V20 Z" fill="none" stroke="#fff" stroke-width="8" stroke-linejoin="round"/><path d="M33 48 L44 59 L64 37" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
await sharp(Buffer.from(badge)).resize(96).png().toFile(out + "badge-96.png");
console.log("icons ok");
