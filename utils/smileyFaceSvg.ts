// Smiley face generator — EXACT port of the approved sample's generator
// (artifact 'smiley', index.html, section "Smiley face generator (sample
// SVG artwork)"). The five functions below are copied VERBATIM from the
// sample (inspection e7b29a52, 2026-12-06), in the same order:
// heartPath, eyesSVG, mouthSVG, extraSVG, faceSVG. Only TypeScript type
// annotations were added; every string literal is unchanged.
// The 100 default face specs in utils/defaultSmileys.ts are the sample's
// own data — this file + that data reproduce the sample's faces exactly.
// Layer order in faceSVG: extra (behind) -> face circle -> cap/flower/
// blush -> eyes -> mouth. viewBox is always 0 0 100 100.
import type { FaceSpec } from './defaultSmileys';

function heartPath(cx: number, cy: number, s: number): string {
  return "M"+cx+" "+(cy+4.6*s)+" C "+(cx-3.4*s)+" "+(cy+1.2*s)+", "+(cx-5.6*s)+" "+(cy-1.2*s)+", "+(cx-5.6*s)+" "+(cy-3.4*s)
    +" C "+(cx-5.6*s)+" "+(cy-6*s)+", "+(cx-2.4*s)+" "+(cy-7.4*s)+", "+cx+" "+(cy-4.4*s)
    +" C "+(cx+2.4*s)+" "+(cy-7.4*s)+", "+(cx+5.6*s)+" "+(cy-6*s)+", "+(cx+5.6*s)+" "+(cy-3.4*s)
    +" C "+(cx+5.6*s)+" "+(cy-1.2*s)+", "+(cx+3.4*s)+" "+(cy+1.2*s)+", "+cx+" "+(cy+4.6*s)+" Z";
}

function eyesSVG(kind: string): string {
  var s = "#3a2a12", str = 'stroke="'+s+'" stroke-width="3.6" fill="none" stroke-linecap="round"';
  switch(kind){
    case "happy": return '<path d="M27 44 Q35 35 43 44" '+str+'/><path d="M57 44 Q65 35 73 44" '+str+'/>';
    case "laugh": return '<path d="M27 37 L43 47 M43 37 L27 47" '+str+'/><path d="M57 37 L73 47 M73 37 L57 47" '+str+'/>';
    case "heart": return '<path d="'+heartPath(35,42,1.5)+'" fill="#ef4456"/><path d="'+heartPath(65,42,1.5)+'" fill="#ef4456"/>';
    case "star":  return '<polygon points="35,33 37.6,39.6 44.6,40.2 39.2,44.6 41,51.4 35,47.6 29,51.4 30.8,44.6 25.4,40.2 32.4,39.6" fill="#f59e0b" stroke="#b45309" stroke-width="1.4"/><polygon points="65,33 67.6,39.6 74.6,40.2 69.2,44.6 71,51.4 65,47.6 59,51.4 60.8,44.6 55.4,40.2 62.4,39.6" fill="#f59e0b" stroke="#b45309" stroke-width="1.4"/>';
    case "sleepy": return '<path d="M27 40 Q35 46 43 40" '+str+'/><path d="M57 40 Q65 46 73 40" '+str+'/><text x="74" y="24" font-size="13" font-weight="700" fill="#2563eb" font-family="sans-serif">Z</text><text x="85" y="14" font-size="9" font-weight="700" fill="#2563eb" font-family="sans-serif">Z</text>';
    case "wink": return '<circle cx="35" cy="42" r="4.6" fill="'+s+'"/><path d="M57 44 Q65 35 73 44" '+str+'/>';
    case "surprised": return '<circle cx="35" cy="42" r="6.6" fill="#fff" stroke="'+s+'" stroke-width="2.4"/><circle cx="35" cy="43" r="2.8" fill="'+s+'"/><circle cx="65" cy="42" r="6.6" fill="#fff" stroke="'+s+'" stroke-width="2.4"/><circle cx="65" cy="43" r="2.8" fill="'+s+'"/>';
    case "shades": return '<rect x="23" y="34" width="23" height="14" rx="6" fill="#1f2937"/><rect x="54" y="34" width="23" height="14" rx="6" fill="#1f2937"/><path d="M46 39 H54" stroke="#1f2937" stroke-width="3.4"/><path d="M23 38 L14 34 M77 38 L86 34" stroke="#1f2937" stroke-width="3.2" stroke-linecap="round"/>';
    case "sad": return '<circle cx="35" cy="44" r="4.4" fill="'+s+'"/><circle cx="65" cy="44" r="4.4" fill="'+s+'"/><path d="M26 33 L43 38 M74 33 L57 38" '+str+'/>';
    case "angry": return '<path d="M26 33 L44 41 M74 33 L56 41" '+str+'/><circle cx="35" cy="47" r="4.4" fill="'+s+'"/><circle cx="65" cy="47" r="4.4" fill="'+s+'"/>';
    case "dizzy": return '<circle cx="35" cy="42" r="7" fill="none" stroke="'+s+'" stroke-width="2.6"/><circle cx="37.5" cy="44.5" r="2.4" fill="'+s+'"/><circle cx="65" cy="42" r="7" fill="none" stroke="'+s+'" stroke-width="2.6"/><circle cx="62.5" cy="39.5" r="2.4" fill="'+s+'"/>';
    case "closed": return '<path d="M27 40 Q35 48 43 40" '+str+'/><path d="M57 40 Q65 48 73 40" '+str+'/>';
    default: return '<circle cx="35" cy="42" r="4.6" fill="'+s+'"/><circle cx="65" cy="42" r="4.6" fill="'+s+'"/>';
  }
}

function mouthSVG(kind: string): string {
  var s = "#3a2a12", str = 'stroke="'+s+'" stroke-width="3.8" fill="none" stroke-linecap="round"';
  switch(kind){
    case "grin": return '<path d="M29 59 Q50 88 71 59 Z" fill="#8a4b16"/><path d="M29 59 Q50 88 71 59 Q50 69 29 59 Z" fill="#ffffff"/>';
    case "laugh": return '<path d="M26 57 Q50 94 74 57 Z" fill="#8a4b16"/><path d="M40 79 Q50 73 60 79 Q50 86 40 79 Z" fill="#f2789f"/>';
    case "o": return '<circle cx="50" cy="68" r="6.6" fill="#8a4b16"/>';
    case "flat": return '<path d="M38 68 H62" '+str+'/>';
    case "sad": return '<path d="M33 75 Q50 61 67 75" '+str+'/>';
    case "smirk": return '<path d="M36 66 Q52 75 67 61" '+str+'/>';
    case "tiny": return '<path d="M42 66 Q50 71 58 66" '+str+'/>';
    case "tongue": return '<path d="M33 62 Q50 78 67 62" '+str+'/><path d="M44 71.5 h12 v6 a6 6 0 0 1 -12 0 Z" fill="#f2789f" stroke="#d14d78" stroke-width="1.4"/>';
    default: return '<path d="M33 62 Q50 78 67 62" '+str+'/>';
  }
}

function extraSVG(kind: string): string {
  switch(kind){
    case "sun": var r=""; for(var i=0;i<8;i++){ r += '<line x1="50" y1="2" x2="50" y2="10" stroke="#f59e0b" stroke-width="4.4" stroke-linecap="round" transform="rotate('+(i*45)+' 50 50)"/>'; } return r;
    case "moon": return '<path d="M85 5 A13.5 13.5 0 1 0 85 33 A10.6 10.6 0 1 1 85 5 Z" fill="#fbbf24" stroke="#d97706" stroke-width="1.4"/>';
    case "eid": return '<path d="M50 -2 A15 15 0 1 0 50 28 A11.8 11.8 0 1 1 50 -2 Z" fill="#fbbf24" stroke="#d97706" stroke-width="1.4" transform="translate(14 -2)"/><polygon points="76,4 77.6,8.4 82.2,8.6 78.6,11.4 79.8,15.9 76,13.3 72.2,15.9 73.4,11.4 69.8,8.6 74.4,8.4" fill="#fbbf24" stroke="#d97706" stroke-width="1"/>';
    case "hearts": return '<path d="'+heartPath(14,24,1.15)+'" fill="#f472b6"/><path d="'+heartPath(87,17,0.95)+'" fill="#ef4456"/>';
    case "tears": return '<path d="M14 48 C18.5 55.5 19.5 60 14 64 C8.5 60 9.5 55.5 14 48 Z" fill="#38bdf8"/><path d="M86 48 C90.5 55.5 91.5 60 86 64 C80.5 60 81.5 55.5 86 48 Z" fill="#38bdf8"/>';
    case "sweat": return '<path d="M84 22 C88.5 29.5 89.5 34 84 38 C78.5 34 79.5 29.5 84 22 Z" fill="#38bdf8"/>';
    case "ring": return '<circle cx="50" cy="50" r="47.5" fill="none" stroke="#dc2626" stroke-width="3.4"/><circle cx="50" cy="50" r="43.5" fill="none" stroke="#16a34a" stroke-width="1.6" stroke-dasharray="3 5"/>';
    case "confetti": return '<circle cx="12" cy="18" r="3" fill="#2563eb"/><circle cx="88" cy="26" r="3" fill="#ec4899"/><rect x="8" y="66" width="6" height="6" rx="1.6" fill="#f59e0b" transform="rotate(20 11 69)"/><rect x="85" y="70" width="6" height="6" rx="1.6" fill="#16a34a" transform="rotate(-18 88 73)"/><circle cx="20" cy="86" r="2.6" fill="#ec4899"/><circle cx="82" cy="88" r="2.6" fill="#2563eb"/>';
    case "sparkle": return '<path d="M13 14 l2.2 5.4 5.4 2.2 -5.4 2.2 -2.2 5.4 -2.2 -5.4 -5.4 -2.2 5.4 -2.2 Z" fill="#f59e0b"/><path d="M85 60 l1.8 4.4 4.4 1.8 -4.4 1.8 -1.8 4.4 -1.8 -4.4 -4.4 -1.8 4.4 -1.8 Z" fill="#f59e0b"/>';
    case "cup": return '<path d="M63 74 h21 v9 a8 8 0 0 1 -8 8 h-5 a8 8 0 0 1 -8 -8 Z" fill="#ffffff" stroke="#94a3b8" stroke-width="2"/><path d="M84 77 q7 3 0 8" fill="none" stroke="#94a3b8" stroke-width="2"/><path d="M68 66 q2.4 -3.4 0 -6.6 M76 66 q2.4 -3.4 0 -6.6" stroke="#f59e0b" stroke-width="2.2" fill="none" stroke-linecap="round"/>';
    case "fire": return '<path d="M84 3 C88.5 9.5 92.5 13 92.5 19.5 a8.5 8.5 0 1 1 -17 0 C75.5 13 79.5 9.5 84 3 Z" fill="#f97316"/><path d="M84 12 c2.6 3.2 4.2 5 4.2 7.8 a4.2 4.2 0 1 1 -8.4 0 c0 -2.8 1.6 -4.6 4.2 -7.8 Z" fill="#fbbf24"/>';
    case "music": return '<text x="6" y="28" font-size="19" fill="#2563eb" font-family="sans-serif">♪</text><text x="79" y="22" font-size="14" fill="#ec4899" font-family="sans-serif">♫</text>';
    case "ball": return '<circle cx="86" cy="80" r="10.5" fill="#dc2626"/><path d="M80 72.5 q4.5 7.5 0 15 M92 72.5 q-4.5 7.5 0 15" stroke="#ffffff" stroke-width="1.6" fill="none" stroke-dasharray="2.2 2.2"/>';
    case "book": return '<rect x="5" y="65" width="21" height="16" rx="2" fill="#2563eb"/><path d="M15.5 65 v16" stroke="#ffffff" stroke-width="2"/><rect x="8.5" y="69.5" width="4.6" height="2" fill="#bfdbfe"/><rect x="18" y="69.5" width="4.6" height="2" fill="#bfdbfe"/><rect x="8.5" y="74" width="4.6" height="2" fill="#bfdbfe"/><rect x="18" y="74" width="4.6" height="2" fill="#bfdbfe"/>';
    case "rain": return '<ellipse cx="23" cy="9" rx="12" ry="7" fill="#cbd5e1"/><ellipse cx="31" cy="5.5" rx="9" ry="6" fill="#e2e8f0"/><path d="M15 21 l-2.2 6 M25 21 l-2.2 6 M35 21 l-2.2 6" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round" fill="none"/>';
    case "flagbd": return '<line x1="82" y1="2" x2="82" y2="27" stroke="#92400e" stroke-width="2.4" stroke-linecap="round"/><rect x="82" y="3" width="17" height="11.5" fill="#006a4e"/><circle cx="90" cy="8.75" r="3.4" fill="#f42a41"/>';
    default: return "";
  }
}

export function faceSVG(f: FaceSpec): string {
  var r = f.r || 40;
  var out = '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="smiley">';
  out += extraSVG(f.extra || "");
  out += '<circle cx="50" cy="50" r="'+r+'" fill="#ffce3d" stroke="#e19a17" stroke-width="2.2"/>';
  if (f.cap) out += '<path d="M27 33 A25 25 0 0 1 73 33 L73 37 L27 37 Z" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.6"/>';
  if (f.flower) out += '<g><circle cx="84" cy="24" r="4.4" fill="#ef4444"/><circle cx="92" cy="30" r="4.4" fill="#ef4444"/><circle cx="84" cy="36" r="4.4" fill="#ef4444"/><circle cx="76" cy="30" r="4.4" fill="#ef4444"/><circle cx="84" cy="30" r="3.4" fill="#fbbf24"/></g>';
  if (f.blush) out += '<ellipse cx="25" cy="57" rx="6.4" ry="3.6" fill="#f9a8a8" opacity="0.85"/><ellipse cx="75" cy="57" rx="6.4" ry="3.6" fill="#f9a8a8" opacity="0.85"/>';
  out += eyesSVG(f.eyes || "dots");
  out += mouthSVG(f.mouth || "smile");
  out += "</svg>";
  return out;
}

export { heartPath, eyesSVG, mouthSVG, extraSVG };
