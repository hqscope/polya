// Polya's texting line (the polya-imessage agent in `imessage/`). One place for the number, so
// the landing page and the app can't drift apart. A student's first text gets a link to
// /connect/imessage, which ties the phone to their account.
//
// iMessage only for now: the line doesn't take Android texts yet, so the copy says "iPhone".

/** As people read it. */
export const POLYA_TEXT_NUMBER_DISPLAY = "(415) 579-6445";

/** E.164, for the link. */
export const POLYA_TEXT_NUMBER = "+14155796445";

/** Opens Messages addressed to Polya, on an iPhone or a Mac. */
export const POLYA_TEXT_HREF = `sms:${POLYA_TEXT_NUMBER}`;
