/**
 * Synthetic sample prompt containing only fake identifiers for local testing.
 * Matches the fake formats handled by PII Shield detectors (email, India phone,
 * PAN, Verhoeff-valid fake Aadhaar, and Luhn-valid test credit card).
 */
export const SAMPLE_FAKE_PROMPT =
  'Onboard customer alice.fake@example.com, phone +91 98765 43210. ' +
  'Verify PAN ABCDE1234F, Aadhaar 2345 6789 0124, and test card 4111-1111-1111-1111 before billing.';
