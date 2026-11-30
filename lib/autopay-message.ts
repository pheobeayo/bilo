// The message a wallet signs to ask the autopay agent to run a schedule right away.
// Shared by browser and server so both build exactly the same text.
export function runNowMessage(scheduleId: string, issuedAt: number) {
  return `Bilo autopay: run schedule ${scheduleId} now.\nIssued at: ${new Date(issuedAt).toISOString()}`;
}
