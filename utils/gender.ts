// Shared gender classification for online counts and the Members
// Male/Female filters, so the Home icon cards and the filtered list
// they open can never disagree. Stored values in the wild: "Male" /
// "Female" / "Other" (signup + profile), "male" / "female" / "other"
// (settings), plus legacy symbol/word variants the Members page has
// always accepted. Anything else (missing, "Not specified", "Other")
// is unknown: counted in total online, never in Male or Female.
const MALE_VALUES = new Set(['male', 'man', 'boy', '♂', '♂️']);
const FEMALE_VALUES = new Set(['female', 'woman', 'girl', '♀', '♀️']);

export function genderKind(gender?: string | null): 'male' | 'female' | 'unknown' {
  const g = String(gender || '').trim().toLowerCase();
  if (MALE_VALUES.has(g)) return 'male';
  if (FEMALE_VALUES.has(g)) return 'female';
  return 'unknown';
}

export const isMaleGender = (gender?: string | null): boolean => genderKind(gender) === 'male';
export const isFemaleGender = (gender?: string | null): boolean => genderKind(gender) === 'female';
