import { describe, expect, it } from 'vitest';
import { detectPersonNames, detectPii } from '../src/detectors/index.js';
import { maskRequestPayload } from '../src/mask.js';

/** @param {string} text */
const namesIn = (text) => detectPersonNames(text).map(({ value }) => value);

// Every name is made up. "Zorvan", "Thakral" and similar words are on no list, so only a cue can find them.
/** @type {Array<[string, string[]]>} */
const HITS = [
  ['Mr. Zorvan Thakral will come', ['Zorvan Thakral']],
  ['Mrs Belvani called', ['Belvani']],
  ['Ms. Riya Kapoor called', ['Riya Kapoor']],
  ['Seen by Dr. Q. Zorvani today', ['Q. Zorvani']],
  ['Dr.Mehta is on leave', ['Mehta']],
  ['mr sharma and dr. mehta agreed', ['sharma', 'mehta']],
  ['Shri Zorvan Lal Thakral', ['Zorvan Lal Thakral']],
  ['Smt. Kamlavati Belvani', ['Kamlavati Belvani']],
  ['Kumari Zelina Thakral', ['Zelina Thakral']],
  ['SHRI RAMESH KUMAR YADAV ADMITTED', ['RAMESH KUMAR YADAV']],
  ['the patient Zorvan Thakral has fever', ['Zorvan Thakral']],
  ['Discharge summary for patient Riya Kapoor, Aadhaar pending', ['Riya Kapoor']],
  ['Patient: Zorvan Thakral, Male, 45', ['Zorvan Thakral']],
  ['Name: Zorvan Thakral Age: 45', ['Zorvan Thakral']],
  ['NAME: ZORVAN THAKRAL SEX: M', ['ZORVAN THAKRAL']],
  ['name: riya kapoor, age 30', ['riya kapoor']],
  ['Patient Name - Zorvan Thakral', ['Zorvan Thakral']],
  ["Father's name: Belvan Thakral", ['Belvan Thakral']],
  ['Name of the patient: Zorvan Thakral', ['Zorvan Thakral']],
  ['{"patient_name": "Zorvan Thakral"}', ['Zorvan Thakral']],
  ['| Name | Riya Thakral |', ['Riya Thakral']],
  ['my name is Zorvan', ['Zorvan']],
  ['Zorvan Thakral S/o Belvan Thakral', ['Zorvan Thakral', 'Belvan Thakral']],
  ['Zelina Thakral, D/o Belvan', ['Zelina Thakral', 'Belvan']],
  ['Sunita Devi W/o Ramesh Yadav', ['Sunita Devi', 'Ramesh Yadav']],
  ['Zorvan is the son of Belvan Thakral', ['Zorvan', 'Belvan Thakral']],
  ['son of Shri Belvan Thakral', ['Belvan Thakral']],
  ['Rajesh Kumar paid the fees', ['Rajesh Kumar']],
  ['Ask Priya about the bill', ['Priya']],
  ['please call priya sharma now', ['priya sharma']],
  ['Zorvan Iyer signed it', ['Zorvan Iyer']],
  ['R. K. Sharma signed it', ['R. K. Sharma']],
  ['Signed by S. Krishnan', ['S. Krishnan']],
  ['Md. Imran Ansari came', ['Md. Imran Ansari']],
  ['Ram Singh came', ['Ram Singh']],
  ["Priya Sharma's report", ['Priya Sharma']],
  ['Priya Thottathil lives in Kochi', ['Priya Thottathil']],
  ['Priya Sharma Mumbai', ['Priya Sharma']],
  ['Rajesh Kumar Bank: HDFC', ['Rajesh Kumar']],
  ['Dr. Zorvan Thakral came. Later Thakral left.', ['Zorvan Thakral', 'Thakral']],
];

const MISSES = [
  'Flights from Mumbai to New Delhi and Bengaluru',
  'Patient from Nagpur, moved to Navi Mumbai',
  'The patient Delhi office is closed',
  'Take Paracetamol and Azithromycin twice a day',
  'The patient Metformin dose is 500 mg',
  'Tab Dolo 650, Pantoprazole, Amoxicillin',
  'the doctor Levofloxacin note',
  'Come in January, March or on Monday',
  'Dr. April schedule',
  'Tablet w/o Sugar, bill w/o GST',
  'Patient c/o Severe Headache',
  'MR Scan and MS Excel',
  'Patient Feedback Form',
  'Patient Discharge Summary',
  'the patient HRCT is ready',
  'Company name: Zorvan Traders',
  'File name: Report',
  'Medicine name: Zorvanol',
  'Hospital name: Asha Clinic',
  '{"name": "pii-shield", "type": "module"}',
  'name: string',
  '| Name | Kind | Size |',
  'Name: GitHub',
  'Dr. Advised rest',
  'Rajiv Gandhi Hospital is on Mahatma Gandhi Road',
  'Indira Gandhi International Airport',
  'Lakshmi Vilas, Krishna river and Ganga water',
  'The asha worker saw a ray of asha',
  'Sri Lanka won the match',
  'Miss Universe and Master Bedroom',
  'He is the son of a farmer',
  'Contact Support or Ask Sales',
  'Hello World. Good Morning India.',
  'Write a function called getUserName in Java',
  'Records for Aadhaar, PAN and UPI in the Uttar Pradesh office',
  'patient [PERSON_NAME_1], phone [PHONE_1], Dr. [PERSON_NAME_2]',
];

describe('detectPersonNames', () => {
  it.each(HITS)('finds the names in: %s', (text, names) => {
    expect(namesIn(text)).toEqual(names);
    for (const { value, start, end } of detectPersonNames(text)) expect(text.slice(start, end)).toBe(value);
  });

  it.each(MISSES)('finds no name in: %s', (text) => {
    expect(namesIn(text)).toEqual([]);
  });

  it('never cuts an address or an ID that holds a name', () => {
    expect(detectPii('Priya.Sharma@example.com, riya@okaxis, Riya.K@abdm').map(({ type }) => type)).toEqual([
      'EMAIL',
      'UPI_ID',
      'ABHA_ADDRESS',
    ]);
  });

  it('runs by default, keeps the title readable, and can be switched off', () => {
    const body = { model: 'm', messages: [{ role: 'user', content: 'Mail Dr. Zorvan Thakral, then Thakral again.' }] };
    const { maskedBody, restoreText } = maskRequestPayload(body);
    expect(maskedBody.messages[0].content).toBe('Mail Dr. [PERSON_NAME_1], then [PERSON_NAME_2] again.');
    expect(restoreText('[PERSON_NAME_1]')).toBe('Zorvan Thakral');
    expect(maskRequestPayload(body, { disabledTypes: ['PERSON_NAME'] }).maskedBody.messages).toEqual(body.messages);
  });

  it('reads a long text quickly', () => {
    const started = performance.now();
    for (const piece of ['Priya Sharma ', 'a-', 'Name ', 'x', 'S/o ', 'R. ', "O'"]) {
      detectPersonNames(piece.repeat(200_000 / piece.length));
    }
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
