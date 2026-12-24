// Quiz System visibility switch (2026-12-24).
//
// The owner asked to HIDE the existing Quiz Board system while a new
// manual quiz system is planned. Nothing is deleted: every page,
// component, API route and database record stays exactly as it was.
// This single flag only removes the entry points (Apps tile, Home
// card, links, toasts) and redirects the quiz routes, so flipping it
// back to false restores the whole system as-is.
//
// The District Conquest daily quiz is a separate game and is NOT
// affected by this flag.
export const QUIZ_SYSTEM_HIDDEN = true;
