import assert from "node:assert/strict";
import { test } from "node:test";

import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from "@supabase/supabase-js";

import { throwIfUnreachable } from "../src/lib/auth-reach.ts";
import { POLYA_ERROR_OFFLINE, userMessage } from "../src/lib/user-message.ts";

test("a check that never got through reads as a connection problem, not as being signed out", () => {
  const dropped = new AuthRetryableFetchError("Failed to fetch", 0);
  assert.throws(() => throwIfUnreachable(dropped), (error) => userMessage(error, { offline: true }) === POLYA_ERROR_OFFLINE);
});

test("a real sign-out is left for the caller to say", () => {
  throwIfUnreachable(null);
  throwIfUnreachable(new AuthSessionMissingError());
  throwIfUnreachable(new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"));
});
