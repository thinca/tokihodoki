import { STORAGE_PREFIX } from "./saved-puzzles.ts";

/** The Google form that takes solving records, as the address answers go to and the name of its field. */
export interface RecordForm {
  action: string;
  field: string;
}

/** The form a pre-filled link of Google Forms opens, null without a link. Throws on a link that is not one. */
export function recordFormOf(prefilledLink: string | undefined): RecordForm | null {
  if (!prefilledLink) return null;
  const { origin, pathname, searchParams } = new URL(prefilledLink);
  const fields = [...searchParams.keys()].filter((key) => /^entry\.\d+$/.test(key));
  if (origin !== "https://docs.google.com" || !/^\/forms\/d\/e\/[\w-]+\/viewform$/.test(pathname) || fields.length !== 1) {
    throw new Error("Not a pre-filled link of a Google form with a single field filled");
  }
  return { action: origin + pathname.replace(/viewform$/, "formResponse"), field: fields[0] };
}

const CONSENT_KEY = `${STORAGE_PREFIX}send-records`;

export function sendsRecords(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSendsRecords(sends: boolean): void {
  try {
    if (sends) localStorage.setItem(CONSENT_KEY, "1");
    else localStorage.removeItem(CONSENT_KEY);
  } catch {
    // Without storage the consent could not be taken back in other tabs, so nothing is sent.
  }
}

export async function sendRecord({ action, field }: RecordForm, link: string): Promise<void> {
  try {
    await fetch(action, {
      method: "POST",
      // The form allows no other site to read its answer, so whether it took the record stays unknown.
      mode: "no-cors",
      // Cookies would tell Google whose account the record comes from.
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      body: new URLSearchParams({ [field]: link }),
    });
  } catch {
    // A record lost while offline is not worth troubling the player who has just solved the puzzle.
  }
}
