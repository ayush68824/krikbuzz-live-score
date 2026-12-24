export const INDIA = [
  "R Sharma",
  "S Gill",
  "V Kohli",
  "S Yadav",
  "R Pant",
  "H Pandya",
  "R Jadeja",
  "A Patel",
  "J Bumrah",
  "M Shami",
  "Y Chahal",
];

export const AUSTRALIA = [
  "D Warner",
  "T Head",
  "S Smith",
  "M Marsh",
  "G Maxwell",
  "T David",
  "M Wade",
  "P Cummins",
  "M Starc",
  "A Zampa",
  "J Hazlewood",
];

export function bowlingOrder(xi) {
  // last four + all-rounders at 6-8
  return [xi[8], xi[9], xi[7], xi[10], xi[6], xi[5]].filter(Boolean);
}
