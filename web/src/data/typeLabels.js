/** Everyday names for the data types. The codes stay in the settings and the placeholders. */
const TYPE_LABELS = /** @type {Record<string, string>} */ ({
  EMAIL: 'Email',
  PHONE: 'Phone',
  AADHAAR: 'Aadhaar',
  ABHA_NUMBER: 'Health ID (ABHA)',
  ABHA_ADDRESS: 'ABHA address',
  PAN: 'PAN card',
  CREDIT_CARD: 'Bank card',
  UPI_ID: 'UPI',
  GSTIN: 'GST number',
  IFSC: 'Bank code (IFSC)',
  BANK_ACCOUNT: 'Bank account',
  PASSPORT: 'Passport',
  VOTER_ID: 'Voter ID',
  DRIVING_LICENCE: 'Driving licence',
  DATE_OF_BIRTH: 'Birth date',
  SSN: 'US social security',
  IP_ADDRESS: 'IP address',
  SECRET: 'Passwords and keys',
  PERSON_NAME: 'Name',
  ADDRESS: 'Address',
});

/** @param {string} type */
export const typeLabel = (type) => TYPE_LABELS[type] ?? type;
