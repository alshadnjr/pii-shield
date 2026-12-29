/** Explains the product with one sentence that goes to the model and back. */
export function Story() {
  return (
    <>
      <section className="section" aria-labelledby="journey-title">
        <h2 id="journey-title" className="section-title">
          One sentence, there and back
        </h2>
        <ol className="journey">
          <li>
            <p className="journey-who">
              You write <span>on your computer</span>
            </p>
            <p className="journey-line">
              Email <span className="journey-value">alice.fake@example.com</span> about card{' '}
              <span className="journey-value">4111 1111 1111 1111</span>.
            </p>
          </li>
          <li>
            <p className="journey-who">
              The model reads <span>on someone else&apos;s computer</span>
            </p>
            <p className="journey-line">
              Email <span className="token-mark">[EMAIL_1]</span> about card{' '}
              <span className="token-mark">[CREDIT_CARD_1]</span>.
            </p>
          </li>
          <li>
            <p className="journey-who">
              You get back <span>with your own values restored</span>
            </p>
            <p className="journey-line">
              Done. I drafted the message to{' '}
              <span className="journey-value">alice.fake@example.com</span>.
            </p>
          </li>
        </ol>
      </section>

      <section className="section reveal" aria-labelledby="finds-title">
        <h2 id="finds-title" className="section-title">
          What it finds, and how
        </h2>
        <dl className="finds">
          <div>
            <dt>Checked with a checksum</dt>
            <dd>Aadhaar numbers and payment cards, so most random numbers are left alone.</dd>
          </div>
          <div>
            <dt>Found by their shape</dt>
            <dd>Emails, phone numbers, PAN, UPI, ABHA health IDs, GSTIN, IFSC, SSN, driving licences and IP addresses.</dd>
          </div>
          <div>
            <dt>Found after a label</dt>
            <dd>
              Bank accounts, passports, voter IDs and birth dates, for example “passport A1234567”.
            </dd>
          </div>
          <div>
            <dt>Secrets</dt>
            <dd>API keys, private keys, and values written after words such as “password:”.</dd>
          </div>
          <div>
            <dt>Names and addresses</dt>
            <dd>
              Names after words such as “Dr” or “patient”, and common Indian names. For other names and
              for addresses, a small model on your own computer can help. It is off at first.
            </dd>
          </div>
          <div>
            <dt>What it can miss</dt>
            <dd>
              Numbers with a typing mistake, and private facts written as normal words. Always read
              the masked text before you trust it.
            </dd>
          </div>
        </dl>
      </section>
    </>
  );
}
