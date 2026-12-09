// The 100 built-in system smileys — seeded into the build, always
// present ("System" badge). Codes + names + face specs are EXACTLY the
// approved sample's (artifact 'smiley', verified by inspection
// 2026-12-06: 100 entries, unique codes, same order). The face spec is
// the sample's own art format — rendered by components/SmileyFace.tsx,
// which ports the sample's faceSVG() generator. There is NO emoji
// character per smiley in the sample; do not substitute emoji art.
export type FaceEyes =
  | 'happy' | 'laugh' | 'sad' | 'angry' | 'star' | 'heart' | 'shades'
  | 'wink' | 'sleepy' | 'closed' | 'surprised' | 'dizzy' | 'dots';
export type FaceMouth =
  | 'grin' | 'smile' | 'tiny' | 'laugh' | 'o' | 'smirk' | 'sad' | 'flat' | 'tongue';
export type FaceExtra =
  | 'sun' | 'moon' | 'cup' | 'eid' | 'ring' | 'confetti' | 'sparkle'
  | 'hearts' | 'tears' | 'sweat' | 'fire' | 'music' | 'ball' | 'book'
  | 'rain' | 'flagbd';

export interface FaceSpec {
  eyes: FaceEyes;
  mouth: FaceMouth;
  extra?: FaceExtra;
  r?: number;
  cap?: boolean;
  flower?: boolean;
  blush?: boolean;
}

export interface DefaultSmiley {
  code: string;
  name: string;
  face: FaceSpec;
  season?: 'eid' | 'boishakh';
}

export const DEFAULT_SMILEYS: DefaultSmiley[] = [
  { code: 'gm', name: 'Good Morning', face: { eyes: 'happy', mouth: 'grin', extra: 'sun', r: 36 } },
  { code: 'gdnt', name: 'Good Night', face: { eyes: 'sleepy', mouth: 'tiny', extra: 'moon' } },
  { code: 'cha', name: 'Cha Time', face: { eyes: 'happy', mouth: 'smile', extra: 'cup' } },
  { code: 'tnx', name: 'Dhonnobad', face: { eyes: 'happy', mouth: 'smile', blush: true } },
  { code: 'eid', name: 'Eid Mubarak', face: { eyes: 'happy', mouth: 'grin', extra: 'eid', cap: true }, season: 'eid' },
  { code: 'salam', name: 'Assalamu Alaikum', face: { eyes: 'happy', mouth: 'smile', cap: true, blush: true }, season: 'eid' },
  { code: 'chand', name: 'Chand Raat', face: { eyes: 'star', mouth: 'grin', extra: 'moon' }, season: 'eid' },
  { code: 'boishakh', name: 'Pohela Boishakh', face: { eyes: 'happy', mouth: 'grin', extra: 'ring', flower: true, blush: true }, season: 'boishakh' },
  { code: 'noboborsho', name: 'Shuvo Noboborsho', face: { eyes: 'star', mouth: 'grin', extra: 'confetti' }, season: 'boishakh' },
  { code: 'mela', name: 'Boishakhi Mela', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' }, season: 'boishakh' },
  { code: 'clap', name: 'Hat Tali', face: { eyes: 'happy', mouth: 'grin', extra: 'sparkle' } },
  { code: 'love', name: 'Love', face: { eyes: 'heart', mouth: 'smile', extra: 'hearts', blush: true } },
  { code: 'crush', name: 'Crush', face: { eyes: 'happy', mouth: 'smirk', extra: 'hearts', blush: true } },
  { code: 'hug', name: 'Hug', face: { eyes: 'happy', mouth: 'grin', blush: true } },
  { code: 'haha', name: 'Haha', face: { eyes: 'laugh', mouth: 'laugh', extra: 'tears' } },
  { code: 'lol', name: 'LOL', face: { eyes: 'laugh', mouth: 'grin', extra: 'tears' } },
  { code: 'cool', name: 'Cool', face: { eyes: 'shades', mouth: 'smirk' } },
  { code: 'wow', name: 'Wow', face: { eyes: 'surprised', mouth: 'o', extra: 'sweat' } },
  { code: 'wink', name: 'Wink', face: { eyes: 'wink', mouth: 'smirk', blush: true } },
  { code: 'smile', name: 'Smile', face: { eyes: 'dots', mouth: 'smile' } },
  { code: 'khushi', name: 'Khushi', face: { eyes: 'happy', mouth: 'smile', extra: 'sparkle' } },
  { code: 'anondo', name: 'Anondo', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' } },
  { code: 'lojja', name: 'Lojja', face: { eyes: 'happy', mouth: 'tiny', blush: true } },
  { code: 'dukkho', name: 'Dukkho', face: { eyes: 'sad', mouth: 'sad' } },
  { code: 'kanna', name: 'Kanna', face: { eyes: 'sad', mouth: 'sad', extra: 'tears' } },
  { code: 'rag', name: 'Rag', face: { eyes: 'angry', mouth: 'flat' } },
  { code: 'obak', name: 'Obak', face: { eyes: 'surprised', mouth: 'o' } },
  { code: 'bhoy', name: 'Bhoy', face: { eyes: 'surprised', mouth: 'flat', extra: 'sweat' } },
  { code: 'ghum', name: 'Ghum', face: { eyes: 'sleepy', mouth: 'tiny' } },
  { code: 'shopno', name: 'Shopno', face: { eyes: 'closed', mouth: 'smile', extra: 'moon' } },
  { code: 'vabchi', name: 'Vabchi', face: { eyes: 'wink', mouth: 'smirk' } },
  { code: 'jiv', name: 'Jiv Ber Kora', face: { eyes: 'happy', mouth: 'tongue' } },
  { code: 'yummy', name: 'Yummy Khabar', face: { eyes: 'closed', mouth: 'tongue', blush: true } },
  { code: 'oshustho', name: 'Oshustho', face: { eyes: 'dizzy', mouth: 'flat' } },
  { code: 'mathaghora', name: 'Matha Ghora', face: { eyes: 'dizzy', mouth: 'o' } },
  { code: 'star', name: 'Star Struck', face: { eyes: 'star', mouth: 'grin', extra: 'sparkle' } },
  { code: 'party', name: 'Party Time', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' } },
  { code: 'agun', name: 'Agun', face: { eyes: 'happy', mouth: 'grin', extra: 'fire' } },
  { code: 'gaan', name: 'Gaan Shunchi', face: { eyes: 'closed', mouth: 'smile', extra: 'music' } },
  { code: 'cricket', name: 'Cricket', face: { eyes: 'happy', mouth: 'grin', extra: 'ball' } },
  { code: 'football', name: 'Football', face: { eyes: 'wink', mouth: 'grin', extra: 'sparkle' } },
  { code: 'boi', name: 'Boi Pora', face: { eyes: 'dots', mouth: 'smile', extra: 'book' } },
  { code: 'porashona', name: 'Porashona', face: { eyes: 'wink', mouth: 'tiny', extra: 'book' } },
  { code: 'brishti', name: 'Brishti', face: { eyes: 'happy', mouth: 'smile', extra: 'rain' } },
  { code: 'sheet', name: 'Sheet Kal', face: { eyes: 'dots', mouth: 'tiny', blush: true } },
  { code: 'gorom', name: 'Gorom', face: { eyes: 'shades', mouth: 'smile', extra: 'sun', r: 36 } },
  { code: 'somudro', name: 'Somudro', face: { eyes: 'shades', mouth: 'grin' } },
  { code: 'vromon', name: 'Vromon', face: { eyes: 'shades', mouth: 'smile', extra: 'sparkle' } },
  { code: 'chobi', name: 'Chobi Tola', face: { eyes: 'wink', mouth: 'smile' } },
  { code: 'selfie', name: 'Selfie', face: { eyes: 'wink', mouth: 'grin', extra: 'sparkle' } },
  { code: 'upohar', name: 'Upohar', face: { eyes: 'happy', mouth: 'grin', extra: 'confetti' } },
  { code: 'jonmodin', name: 'Jonmodin', face: { eyes: 'star', mouth: 'laugh', extra: 'confetti' } },
  { code: 'cake', name: 'Cake Kata', face: { eyes: 'happy', mouth: 'grin', extra: 'sparkle' } },
  { code: 'golap', name: 'Golap', face: { eyes: 'heart', mouth: 'smile', flower: true } },
  { code: 'ful', name: 'Ful', face: { eyes: 'happy', mouth: 'smile', flower: true, blush: true } },
  { code: 'coffee', name: 'Coffee', face: { eyes: 'sleepy', mouth: 'smile', extra: 'cup' } },
  { code: 'adda', name: 'Adda', face: { eyes: 'laugh', mouth: 'grin', extra: 'cup' } },
  { code: 'bondhu', name: 'Bondhu', face: { eyes: 'happy', mouth: 'grin' } },
  { code: 'bestie', name: 'Best Friend', face: { eyes: 'heart', mouth: 'grin', extra: 'hearts' } },
  { code: 'misskori', name: 'Miss Kori', face: { eyes: 'sad', mouth: 'tiny', extra: 'hearts' } },
  { code: 'sorry', name: 'Sorry', face: { eyes: 'sad', mouth: 'tiny', blush: true } },
  { code: 'please', name: 'Please', face: { eyes: 'happy', mouth: 'tiny', blush: true } },
  { code: 'doa', name: 'Doa', face: { eyes: 'closed', mouth: 'smile', extra: 'sparkle', cap: true } },
  { code: 'ramadan', name: 'Ramadan', face: { eyes: 'happy', mouth: 'smile', extra: 'moon', cap: true }, season: 'eid' },
  { code: 'iftar', name: 'Iftar', face: { eyes: 'happy', mouth: 'grin', extra: 'moon' }, season: 'eid' },
  { code: 'jumma', name: 'Jumma Mubarak', face: { eyes: 'closed', mouth: 'smile', cap: true }, season: 'eid' },
  { code: 'hajj', name: 'Hajj', face: { eyes: 'happy', mouth: 'smile', extra: 'sparkle', cap: true }, season: 'eid' },
  { code: 'bijoy', name: 'Bijoy', face: { eyes: 'star', mouth: 'grin', extra: 'flagbd' } },
  { code: 'shadhinota', name: 'Shadhinota', face: { eyes: 'happy', mouth: 'grin', extra: 'flagbd' } },
  { code: 'ekushey', name: 'Ekushey', face: { eyes: 'dots', mouth: 'smile', extra: 'flagbd' } },
  { code: 'bangla', name: 'Bangla', face: { eyes: 'happy', mouth: 'smile', extra: 'flagbd' } },
  { code: 'dhaka', name: 'Dhaka', face: { eyes: 'shades', mouth: 'smirk' } },
  { code: 'gram', name: 'Gram', face: { eyes: 'happy', mouth: 'smile', extra: 'sun', r: 36 } },
  { code: 'nodi', name: 'Nodi', face: { eyes: 'closed', mouth: 'smile', extra: 'sparkle' } },
  { code: 'nouka', name: 'Nouka', face: { eyes: 'happy', mouth: 'grin' } },
  { code: 'ilish', name: 'Ilish', face: { eyes: 'closed', mouth: 'tongue' } },
  { code: 'biryani', name: 'Biryani', face: { eyes: 'happy', mouth: 'tongue' } },
  { code: 'fuchka', name: 'Fuchka', face: { eyes: 'wink', mouth: 'tongue' } },
  { code: 'mishti', name: 'Mishti', face: { eyes: 'closed', mouth: 'grin', blush: true } },
  { code: 'aam', name: 'Aam', face: { eyes: 'happy', mouth: 'grin', extra: 'sun', r: 36 } },
  { code: 'kathal', name: 'Kathal', face: { eyes: 'laugh', mouth: 'grin' } },
  { code: 'porikkha', name: 'Porikkha', face: { eyes: 'dizzy', mouth: 'flat', extra: 'book' } },
  { code: 'pass', name: 'Pass Korechi', face: { eyes: 'star', mouth: 'laugh', extra: 'sparkle' } },
  { code: 'fail', name: 'Fail Korechi', face: { eyes: 'sad', mouth: 'sad', extra: 'sweat' } },
  { code: 'chakri', name: 'Chakri', face: { eyes: 'dots', mouth: 'smile' } },
  { code: 'taka', name: 'Taka', face: { eyes: 'star', mouth: 'smirk', extra: 'sparkle' } },
  { code: 'borolok', name: 'Borolok', face: { eyes: 'shades', mouth: 'grin', extra: 'sparkle' } },
  { code: 'gorib', name: 'Gorib', face: { eyes: 'sad', mouth: 'tiny' } },
  { code: 'ratjaga', name: 'Rat Jaga', face: { eyes: 'sleepy', mouth: 'o', extra: 'moon' } },
  { code: 'shokal', name: 'Shuvo Shokal', face: { eyes: 'happy', mouth: 'smile', extra: 'sun', r: 36 } },
  { code: 'bikel', name: 'Shuvo Bikel', face: { eyes: 'happy', mouth: 'smile', extra: 'sparkle' } },
  { code: 'shondha', name: 'Shondha', face: { eyes: 'closed', mouth: 'smile', extra: 'moon' } },
  { code: 'jhor', name: 'Jhor Brishti', face: { eyes: 'surprised', mouth: 'o', extra: 'rain' } },
  { code: 'rongdhonu', name: 'Rongdhonu', face: { eyes: 'star', mouth: 'smile', extra: 'sparkle' } },
  { code: 'baby', name: 'Baby', face: { eyes: 'happy', mouth: 'tiny', blush: true } },
  { code: 'cute', name: 'Cute', face: { eyes: 'heart', mouth: 'tiny', extra: 'hearts', blush: true } },
  { code: 'hero', name: 'Hero', face: { eyes: 'shades', mouth: 'grin' } },
  { code: 'villain', name: 'Villain', face: { eyes: 'angry', mouth: 'smirk' } },
  { code: 'police', name: 'Police', face: { eyes: 'shades', mouth: 'flat' } },
  { code: 'doctor', name: 'Doctor', face: { eyes: 'dots', mouth: 'smile', extra: 'sparkle' } },
];

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// The Elite smiley pack: 10 extra system smileys, usable ONLY by
// active Elite members. Faces reuse the existing FaceSpec vocabulary
// (no new art kinds) so SmileyFace renders them unchanged. Codes are
// EXACTLY server/utils/defaultSmileyCodes.js ELITE_SMILEY_CODES (same
// set, same order) — the server gates usage on those codes, and the
// picker only shows this tab to active Elite members (see
// services/smileyService.ts + components/SmileyPicker.tsx). Everyone
// can still SEE an Elite smiley in someone else's post: rendering is
// a live lookup over defaults + Elite + uploads.
export const ELITE_SMILEYS: DefaultSmiley[] = [
  { code: 'crown', name: 'Elite Crown', face: { eyes: 'star', mouth: 'grin', extra: 'sparkle', cap: true } },
  { code: 'gold', name: 'Solid Gold', face: { eyes: 'star', mouth: 'laugh', extra: 'sparkle' } },
  { code: 'vip', name: 'VIP', face: { eyes: 'shades', mouth: 'smirk', extra: 'sparkle' } },
  { code: 'royal', name: 'Royal', face: { eyes: 'happy', mouth: 'smile', extra: 'ring', cap: true } },
  { code: 'gem', name: 'Gem', face: { eyes: 'star', mouth: 'smile', extra: 'sparkle', blush: true } },
  { code: 'champ', name: 'Champion', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' } },
  { code: 'legend', name: 'Legend', face: { eyes: 'star', mouth: 'grin', extra: 'fire' } },
  { code: 'elite', name: 'Elite', face: { eyes: 'shades', mouth: 'grin', extra: 'fire' } },
  { code: 'diamond', name: 'Diamond', face: { eyes: 'star', mouth: 'smile', extra: 'sparkle' } },
  { code: 'trophy', name: 'Trophy', face: { eyes: 'happy', mouth: 'grin', extra: 'confetti' } },
];

// The sample's seasonal banner list (renderSeason): exactly these 3.
export const SEASONAL_EID_CODES = ['eid', 'salam', 'chand'];

export function getDefaultSmiley(code: string): DefaultSmiley | undefined {
  return DEFAULT_SMILEYS.find((d) => d.code === code) || ELITE_SMILEYS.find((d) => d.code === code);
}
