// Only an entire reader query can identify an entry. Leave dates, ranges with
// units, multi-entry questions and prose to ordinary search. Avoid broad NFKC
// conversion here so circled numbers and nonstandard dashes keep their meaning.
export function referenceFor(text) {
  const q = text.trim().replace(/[０-９－]/gu, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const label = /^(?:第\s*(\d{1,6})\s*[节節]\s*)?第\s*(\d{1,6})\s*[条條]$/u.exec(q);
  if (label) {
    return { section: label[1] ? String(Number(label[1])) : null, number: String(Number(label[2])) };
  }
  // The book prints unpadded section-entry pairs. Date-like 04-04 stays text.
  const id = /^([1-9]\d?)\s*-\s*([1-9]\d?)$/u.exec(q);
  return id ? { section: id[1], number: id[2] } : null;
}
