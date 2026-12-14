/**
 * One request_id per unchanged ticket payload.
 *
 * The server answers a repeated request_id with the ticket it already saved. If the id were
 * new on every click, pressing save again after a lost reply (network drop) would create a
 * second ticket, a second sticker and a second deposit dialog. Changing any field changes the
 * signature, so a corrected ticket gets a fresh id.
 */
export type RequestIdState = { sig: string; id: string } | null;

export function nextRequestId(
  prev: RequestIdState,
  sig: string,
  make: () => string,
): { sig: string; id: string } {
  return prev && prev.sig === sig ? prev : { sig, id: make() };
}
