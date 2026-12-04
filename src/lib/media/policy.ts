/**
 * Branding reuse decisions. A public image is not reusable.
 * Public-domain copyright does not remove trademark rights.
 */

export const TRADEMARK_NOTICE =
  "Copyright permission does not grant trademark rights and does not imply official affiliation, sponsorship, or endorsement.";

export type AcceptedLicense = "CC0" | "CC-BY" | "CC-BY-SA" | "public_domain";

export type LicenseDecision =
  | {
      accepted: true;
      license: AcceptedLicense;
      attributionRequired: boolean;
      modificationAllowed: boolean;
      licenseUrl: string;
      trademarkNotice: string;
    }
  | { accepted: false; reason: string };

const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";
const PD_URL = "https://creativecommons.org/publicdomain/mark/1.0/";

function compact(value: string) {
  return value.toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ").trim();
}

export function stripHtml(value: string | null | undefined) {
  if (!value) return null;
  const text = value
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 0 ? text : null;
}

export function decideReuseLicense(input: {
  shortName: string | null;
  licenseUrl: string | null;
  author: string | null;
}): LicenseDecision {
  const name = compact(input.shortName ?? "");
  if (!name) return { accepted: false, reason: "unknown_license" };
  if (/non.?commercial|\bnc\b|fair use|all rights reserved|copyrighted|trademarked/.test(name)) {
    return { accepted: false, reason: "restricted_or_unlicensed" };
  }
  const noDerivatives = /no derivatives|\bnd\b/.test(name);
  const shareAlike = /share alike|\bsa\b/.test(name);
  const by = /\bby\b|attribution/.test(name);
  const cc0 = /cc0|public domain zero/.test(name);
  const pd = /public domain|^pd$/.test(name);

  let license: AcceptedLicense | null = null;
  if (cc0) license = "CC0";
  else if (pd && !by) license = "public_domain";
  else if (shareAlike && by && !noDerivatives) license = "CC-BY-SA";
  else if (by && !noDerivatives && !shareAlike) license = "CC-BY";
  else if (noDerivatives && by) license = "CC-BY";
  else return { accepted: false, reason: "unsupported_or_unknown_license" };

  const attributionRequired = license === "CC-BY" || license === "CC-BY-SA";
  const author = stripHtml(input.author);
  if (attributionRequired && !author) {
    return { accepted: false, reason: "required_attribution_missing" };
  }
  const supplied = input.licenseUrl?.trim().replace(/^http:\/\/creativecommons\.org\//i, "https://creativecommons.org/") ?? "";
  const licenseUrl = supplied.startsWith("https://")
    ? supplied
    : license === "CC0"
      ? CC0_URL
      : license === "public_domain"
        ? PD_URL
        : "";
  if (!licenseUrl.startsWith("https://")) {
    return { accepted: false, reason: "license_url_missing" };
  }
  return {
    accepted: true,
    license,
    attributionRequired,
    modificationAllowed: !noDerivatives,
    licenseUrl,
    trademarkNotice: TRADEMARK_NOTICE,
  };
}

export function attributionText(input: {
  author: string | null;
  license: AcceptedLicense;
  licenseUrl: string;
}) {
  const author = stripHtml(input.author) ?? "rights holder not named";
  return `${author}. License: ${input.license}. ${input.licenseUrl}. ${TRADEMARK_NOTICE}`;
}
