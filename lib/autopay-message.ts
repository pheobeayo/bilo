// Messages a wallet signs to prove to the server that it owns an autopay schedule.
// Shared by browser and server so both build exactly the same text. Each action has its own wording,
// so a signature for one can never be used for another.

const issued = (issuedAt: number) => `Issued at: ${new Date(issuedAt).toISOString()}`;

/** Run a schedule right away. */
export function runNowMessage(scheduleId: string, issuedAt: number) {
  return `Bilo autopay: run schedule ${scheduleId} now.\n${issued(issuedAt)}`;
}

export type RegisterTerms = { mandateId: number; target: string; amountNgn: number; everyDays: number };

/** Turn on a schedule. Covers the amount and frequency, which the on-chain mandate does not fix. */
export function registerMessage(t: RegisterTerms, issuedAt: number) {
  return `Bilo autopay: turn on mandate #${t.mandateId}.\nBill: ${t.target}\nAmount: NGN ${t.amountNgn}\nEvery: ${t.everyDays} day(s)\n${issued(issuedAt)}`;
}

/** See the phone, meter and payment details of a wallet's schedules. Moves no money. */
export function viewMessage(wallet: string, issuedAt: number) {
  return `Bilo autopay: show the autopay details for ${wallet.toLowerCase()}.\nThis only shows details for one hour. It cannot move money.\n${issued(issuedAt)}`;
}
