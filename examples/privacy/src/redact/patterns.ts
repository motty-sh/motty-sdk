import type { Found, Kind } from "./placeholders";

type Rule = { kind: Kind; pattern: RegExp; valid?: (match: string) => boolean };

// Each a token whose prefix says what it is, after gitleaks' rules
const SECRETS = [
  "gh[pousr]_[A-Za-z0-9]{36}",
  "github_pat_\\w{82}",
  "glpat-[\\w-]{20,}",
  // OpenAI's and Anthropic's keys, and every other that starts so
  "sk-[\\w-]{20,}",
  "(?:sk|rk)_(?:test|live|prod)_[A-Za-z0-9]{10,99}",
  "whsec_[A-Za-z0-9]{32,}",
  "(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}",
  "AIza[\\w-]{35}",
  "xox[abposre]-[A-Za-z0-9-]{10,}",
  "xapp-\\d-[A-Za-z0-9-]+",
  "npm_[A-Za-z0-9]{36}",
  "hf_[A-Za-z]{34}",
  "SG\\.[\\w-]{22}\\.[\\w-]{43}",
];

function luhn(number: string): boolean {
  const digits = number.replace(/\D/g, "");
  let sum = 0;
  for (let place = 0; place < digits.length; place++) {
    let digit = Number(digits[digits.length - 1 - place]);
    if (place % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

// ISO 13616: the first four characters moved to the end, letters as 10 to 35, leave 1 mod 97
function iban(text: string): boolean {
  const compact = text.replaceAll(" ", "");
  if (compact.length < 15 || compact.length > 34) return false;
  let rest = 0;
  for (const character of compact.slice(4) + compact.slice(0, 4)) {
    const value = Number.parseInt(character, 36);
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
  }
  return rest === 1;
}

const ipv6 = (text: string) => /[0-9A-Fa-f]/.test(text) && URL.canParse(`http://[${text}]`);

const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";

// Where two rules match the same text, the first names its kind
const RULES: Rule[] = [
  {
    kind: "SECRET",
    pattern:
      /-----BEGIN[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----/g,
  },
  { kind: "SECRET", pattern: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]*/g },
  { kind: "SECRET", pattern: new RegExp(`\\b(?:${SECRETS.join("|")})`, "g") },
  { kind: "EMAIL", pattern: /[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { kind: "CARD", pattern: /\b\d(?:[ -]?\d){12,18}\b/g, valid: luhn },
  {
    kind: "IBAN",
    pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
    valid: iban,
  },
  { kind: "PHONE", pattern: /(?<![\w+])\+\d(?:[ .()-]{0,2}\d){6,14}(?!\w)/g },
  { kind: "PHONE", pattern: /(?<![\w(])(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\w)/g },
  { kind: "IP", pattern: new RegExp(`(?<![\\w.])(?:${OCTET}\\.){3}${OCTET}(?!\\.?\\d)`, "g") },
  {
    kind: "IP",
    pattern: /(?<![\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])/g,
    valid: ipv6,
  },
];

export function matched(texts: readonly string[]): Found[] {
  return texts.flatMap((text) =>
    RULES.flatMap(({ kind, pattern, valid }) =>
      [...text.matchAll(pattern)]
        .map(([value]) => value)
        .filter((value) => valid === undefined || valid(value))
        .map((value) => ({ kind, value })),
    ),
  );
}
