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
  { code: 'cha', name: 'Tea Time', face: { eyes: 'happy', mouth: 'smile', extra: 'cup' } },
  { code: 'tnx', name: 'Thank You', face: { eyes: 'happy', mouth: 'smile', blush: true } },
  { code: 'eid', name: 'Eid Mubarak', face: { eyes: 'happy', mouth: 'grin', extra: 'eid', cap: true }, season: 'eid' },
  { code: 'salam', name: 'Assalamu Alaikum', face: { eyes: 'happy', mouth: 'smile', cap: true, blush: true }, season: 'eid' },
  { code: 'chand', name: 'Moon Night', face: { eyes: 'star', mouth: 'grin', extra: 'moon' }, season: 'eid' },
  { code: 'boishakh', name: 'Pohela Boishakh', face: { eyes: 'happy', mouth: 'grin', extra: 'ring', flower: true, blush: true }, season: 'boishakh' },
  { code: 'noboborsho', name: 'Happy New Year', face: { eyes: 'star', mouth: 'grin', extra: 'confetti' }, season: 'boishakh' },
  { code: 'mela', name: 'New Year Fair', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' }, season: 'boishakh' },
  { code: 'clap', name: 'Applause', face: { eyes: 'happy', mouth: 'grin', extra: 'sparkle' } },
  { code: 'love', name: 'Love', face: { eyes: 'heart', mouth: 'smile', extra: 'hearts', blush: true } },
  { code: 'crush', name: 'Crush', face: { eyes: 'happy', mouth: 'smirk', extra: 'hearts', blush: true } },
  { code: 'hug', name: 'Hug', face: { eyes: 'happy', mouth: 'grin', blush: true } },
  { code: 'haha', name: 'Haha', face: { eyes: 'laugh', mouth: 'laugh', extra: 'tears' } },
  { code: 'lol', name: 'LOL', face: { eyes: 'laugh', mouth: 'grin', extra: 'tears' } },
  { code: 'cool', name: 'Cool', face: { eyes: 'shades', mouth: 'smirk' } },
  { code: 'wow', name: 'Wow', face: { eyes: 'surprised', mouth: 'o', extra: 'sweat' } },
  { code: 'wink', name: 'Wink', face: { eyes: 'wink', mouth: 'smirk', blush: true } },
  { code: 'smile', name: 'Smile', face: { eyes: 'dots', mouth: 'smile' } },
  { code: 'khushi', name: 'Happy', face: { eyes: 'happy', mouth: 'smile', extra: 'sparkle' } },
  { code: 'anondo', name: 'Joy', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' } },
  { code: 'lojja', name: 'Shy', face: { eyes: 'happy', mouth: 'tiny', blush: true } },
  { code: 'dukkho', name: 'Sad', face: { eyes: 'sad', mouth: 'sad' } },
  { code: 'kanna', name: 'Crying', face: { eyes: 'sad', mouth: 'sad', extra: 'tears' } },
  { code: 'rag', name: 'Angry', face: { eyes: 'angry', mouth: 'flat' } },
  { code: 'obak', name: 'Surprised', face: { eyes: 'surprised', mouth: 'o' } },
  { code: 'bhoy', name: 'Scared', face: { eyes: 'surprised', mouth: 'flat', extra: 'sweat' } },
  { code: 'ghum', name: 'Sleepy', face: { eyes: 'sleepy', mouth: 'tiny' } },
  { code: 'shopno', name: 'Dream', face: { eyes: 'closed', mouth: 'smile', extra: 'moon' } },
  { code: 'vabchi', name: 'Thinking', face: { eyes: 'wink', mouth: 'smirk' } },
  { code: 'jiv', name: 'Tongue Out', face: { eyes: 'happy', mouth: 'tongue' } },
  { code: 'yummy', name: 'Yummy Food', face: { eyes: 'closed', mouth: 'tongue', blush: true } },
  { code: 'oshustho', name: 'Unwell', face: { eyes: 'dizzy', mouth: 'flat' } },
  { code: 'mathaghora', name: 'Dizzy', face: { eyes: 'dizzy', mouth: 'o' } },
  { code: 'star', name: 'Star Struck', face: { eyes: 'star', mouth: 'grin', extra: 'sparkle' } },
  { code: 'party', name: 'Party Time', face: { eyes: 'laugh', mouth: 'laugh', extra: 'confetti' } },
  { code: 'agun', name: 'Fire', face: { eyes: 'happy', mouth: 'grin', extra: 'fire' } },
  { code: 'gaan', name: 'Listening to Music', face: { eyes: 'closed', mouth: 'smile', extra: 'music' } },
  { code: 'cricket', name: 'Cricket', face: { eyes: 'happy', mouth: 'grin', extra: 'ball' } },
  { code: 'football', name: 'Football', face: { eyes: 'wink', mouth: 'grin', extra: 'sparkle' } },
  { code: 'boi', name: 'Reading', face: { eyes: 'dots', mouth: 'smile', extra: 'book' } },
  { code: 'porashona', name: 'Studying', face: { eyes: 'wink', mouth: 'tiny', extra: 'book' } },
  { code: 'brishti', name: 'Rain', face: { eyes: 'happy', mouth: 'smile', extra: 'rain' } },
  { code: 'sheet', name: 'Winter', face: { eyes: 'dots', mouth: 'tiny', blush: true } },
  { code: 'gorom', name: 'Hot', face: { eyes: 'shades', mouth: 'smile', extra: 'sun', r: 36 } },
  { code: 'somudro', name: 'Sea', face: { eyes: 'shades', mouth: 'grin' } },
  { code: 'vromon', name: 'Travel', face: { eyes: 'shades', mouth: 'smile', extra: 'sparkle' } },
  { code: 'chobi', name: 'Photography', face: { eyes: 'wink', mouth: 'smile' } },
  { code: 'selfie', name: 'Selfie', face: { eyes: 'wink', mouth: 'grin', extra: 'sparkle' } },
  { code: 'upohar', name: 'Gift', face: { eyes: 'happy', mouth: 'grin', extra: 'confetti' } },
  { code: 'jonmodin', name: 'Birthday', face: { eyes: 'star', mouth: 'laugh', extra: 'confetti' } },
  { code: 'cake', name: 'Cutting Cake', face: { eyes: 'happy', mouth: 'grin', extra: 'sparkle' } },
  { code: 'golap', name: 'Rose', face: { eyes: 'heart', mouth: 'smile', flower: true } },
  { code: 'ful', name: 'Flower', face: { eyes: 'happy', mouth: 'smile', flower: true, blush: true } },
  { code: 'coffee', name: 'Coffee', face: { eyes: 'sleepy', mouth: 'smile', extra: 'cup' } },
  { code: 'adda', name: 'Hangout', face: { eyes: 'laugh', mouth: 'grin', extra: 'cup' } },
  { code: 'bondhu', name: 'Friend', face: { eyes: 'happy', mouth: 'grin' } },
  { code: 'bestie', name: 'Best Friend', face: { eyes: 'heart', mouth: 'grin', extra: 'hearts' } },
  { code: 'misskori', name: 'Miss You', face: { eyes: 'sad', mouth: 'tiny', extra: 'hearts' } },
  { code: 'sorry', name: 'Sorry', face: { eyes: 'sad', mouth: 'tiny', blush: true } },
  { code: 'please', name: 'Please', face: { eyes: 'happy', mouth: 'tiny', blush: true } },
  { code: 'doa', name: 'Prayer', face: { eyes: 'closed', mouth: 'smile', extra: 'sparkle', cap: true } },
  { code: 'ramadan', name: 'Ramadan', face: { eyes: 'happy', mouth: 'smile', extra: 'moon', cap: true }, season: 'eid' },
  { code: 'iftar', name: 'Iftar', face: { eyes: 'happy', mouth: 'grin', extra: 'moon' }, season: 'eid' },
  { code: 'jumma', name: 'Jumma Mubarak', face: { eyes: 'closed', mouth: 'smile', cap: true }, season: 'eid' },
  { code: 'hajj', name: 'Hajj', face: { eyes: 'happy', mouth: 'smile', extra: 'sparkle', cap: true }, season: 'eid' },
  { code: 'bijoy', name: 'Victory', face: { eyes: 'star', mouth: 'grin', extra: 'flagbd' } },
  { code: 'shadhinota', name: 'Independence', face: { eyes: 'happy', mouth: 'grin', extra: 'flagbd' } },
  { code: 'ekushey', name: 'Ekushey', face: { eyes: 'dots', mouth: 'smile', extra: 'flagbd' } },
  { code: 'bangla', name: 'Bangla', face: { eyes: 'happy', mouth: 'smile', extra: 'flagbd' } },
  { code: 'dhaka', name: 'Dhaka', face: { eyes: 'shades', mouth: 'smirk' } },
  { code: 'gram', name: 'Village', face: { eyes: 'happy', mouth: 'smile', extra: 'sun', r: 36 } },
  { code: 'nodi', name: 'River', face: { eyes: 'closed', mouth: 'smile', extra: 'sparkle' } },
  { code: 'nouka', name: 'Boat', face: { eyes: 'happy', mouth: 'grin' } },
  { code: 'ilish', name: 'Ilish', face: { eyes: 'closed', mouth: 'tongue' } },
  { code: 'biryani', name: 'Biryani', face: { eyes: 'happy', mouth: 'tongue' } },
  { code: 'fuchka', name: 'Fuchka', face: { eyes: 'wink', mouth: 'tongue' } },
  { code: 'mishti', name: 'Sweets', face: { eyes: 'closed', mouth: 'grin', blush: true } },
  { code: 'aam', name: 'Mango', face: { eyes: 'happy', mouth: 'grin', extra: 'sun', r: 36 } },
  { code: 'kathal', name: 'Jackfruit', face: { eyes: 'laugh', mouth: 'grin' } },
  { code: 'porikkha', name: 'Exam', face: { eyes: 'dizzy', mouth: 'flat', extra: 'book' } },
  { code: 'pass', name: 'Passed', face: { eyes: 'star', mouth: 'laugh', extra: 'sparkle' } },
  { code: 'fail', name: 'Failed', face: { eyes: 'sad', mouth: 'sad', extra: 'sweat' } },
  { code: 'chakri', name: 'Job', face: { eyes: 'dots', mouth: 'smile' } },
  { code: 'taka', name: 'Taka', face: { eyes: 'star', mouth: 'smirk', extra: 'sparkle' } },
  { code: 'borolok', name: 'Rich', face: { eyes: 'shades', mouth: 'grin', extra: 'sparkle' } },
  { code: 'gorib', name: 'Broke', face: { eyes: 'sad', mouth: 'tiny' } },
  { code: 'ratjaga', name: 'Up All Night', face: { eyes: 'sleepy', mouth: 'o', extra: 'moon' } },
  { code: 'shokal', name: 'Good Morning', face: { eyes: 'happy', mouth: 'smile', extra: 'sun', r: 36 } },
  { code: 'bikel', name: 'Good Afternoon', face: { eyes: 'happy', mouth: 'smile', extra: 'sparkle' } },
  { code: 'shondha', name: 'Evening', face: { eyes: 'closed', mouth: 'smile', extra: 'moon' } },
  { code: 'jhor', name: 'Storm', face: { eyes: 'surprised', mouth: 'o', extra: 'rain' } },
  { code: 'rongdhonu', name: 'Rainbow', face: { eyes: 'star', mouth: 'smile', extra: 'sparkle' } },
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
