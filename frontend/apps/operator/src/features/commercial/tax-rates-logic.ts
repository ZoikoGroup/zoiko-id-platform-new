/** The countries of the ten price markets, with the name of each one's tax and its usual standard rate, so an operator does not type them.
 * The rate is a starting point only: nothing is saved until the operator ticks the country and saves, and Finance should confirm the figure.
 * The United States has no national sales tax and Canada's provinces add their own, so those are noted and not guessed. */
export type Suggestion = { country: string; market: string; taxName: string; percent: string; note?: string };

const eu = (rates: string): Suggestion[] =>
  rates.split(" ").map((pair) => {
    const [country, percent] = pair.split(":") as [string, string];
    return { country, market: "EU", taxName: "VAT", percent };
  });

export const SUGGESTIONS: Suggestion[] = [
  { country: "US", market: "US", taxName: "Sales tax", percent: "", note: "Differs by state. Enter 0 if you do not collect it." },
  { country: "GB", market: "UK", taxName: "VAT", percent: "20" },
  ...eu("AT:20 BE:21 BG:20 HR:25 CY:19 CZ:21 DK:25 EE:24 FI:25.5 FR:20 DE:19 GR:24 HU:27 IE:23 IT:22 LV:21 LT:21 LU:17 MT:18 NL:21 PL:23 PT:23 RO:21 SK:23 SI:22 ES:21 SE:25"),
  { country: "IN", market: "IN", taxName: "GST", percent: "18" },
  { country: "CA", market: "CA", taxName: "GST", percent: "5", note: "Federal rate only; some provinces charge more." },
  { country: "ZA", market: "ZA", taxName: "VAT", percent: "15" },
  { country: "KE", market: "KE", taxName: "VAT", percent: "16" },
  { country: "NG", market: "NG", taxName: "VAT", percent: "7.5" },
  { country: "AU", market: "AU", taxName: "GST", percent: "10" },
  { country: "SG", market: "SG", taxName: "GST", percent: "9" },
];

export const MARKETS = ["US", "UK", "EU", "IN", "CA", "ZA", "KE", "NG", "AU", "SG"];

const names = new Intl.DisplayNames(["en"], { type: "region" });
export const countryName = (code: string): string => names.of(code) ?? code;

/** A percentage from 0 to below 100 with at most 3 decimals, and a name for it. */
export const rowReady = (row: { taxName: string; percent: string }): boolean => row.taxName.trim().length > 0 && /^\d{1,2}(\.\d{1,3})?$/.test(row.percent.trim());
