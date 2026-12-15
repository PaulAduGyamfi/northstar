// The suffix stays part of a single literal preference. The full state name
// and common local names are only search terms.
export const US_STATES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  PR: "Puerto Rico",
};

const boroughs = new Set([
  "Bronx, NY",
  "Brooklyn, NY",
  "Manhattan, NY",
  "Queens, NY",
  "Staten Island, NY",
]);
const localNames: Record<string, string> = {
  "New York, NY": "NYC New York City",
  "Los Angeles, CA": "LA",
  "San Francisco, CA": "SF Bay Area",
  "San Jose, CA": "Silicon Valley Bay Area",
  "Oakland, CA": "East Bay Area",
  "Dallas, TX": "DFW",
  "Fort Worth, TX": "DFW",
  "Austin, TX": "ATX",
  "Washington, DC": "Washington DC",
  "Bengaluru, India": "Bangalore",
  "Mumbai, India": "Bombay",
  "Kolkata, India": "Calcutta",
  "Chennai, India": "Madras",
  "São Paulo, Brazil": "Brasil",
  "Munich, Germany": "München Deutschland",
  "Mexico City, Mexico": "Ciudad de México CDMX",
  "Dubai, United Arab Emirates": "UAE",
};

export function usPlace(value: string) {
  const state = US_STATES[value.slice(-2)];
  const borough = boroughs.has(value);
  const names = borough ? "NYC New York City" : localNames[value];
  return {
    value,
    detail: borough ? "Borough · New York City" : "City · United States",
    region: state,
    country: "United States",
    aliases: names,
  };
}

const provinces: Record<string, string> = {
  Alberta: "AB",
  "British Columbia": "BC",
  Manitoba: "MB",
  "New Brunswick": "NB",
  "Newfoundland and Labrador": "NL",
  "Northwest Territories": "NT",
  "Nova Scotia": "NS",
  Nunavut: "NU",
  Ontario: "ON",
  "Prince Edward Island": "PE",
  Quebec: "QC",
  Saskatchewan: "SK",
  Yukon: "YT",
};
const australianStates: Record<string, string> = {
  ACT: "Australian Capital Territory",
  NSW: "New South Wales",
  NT: "Northern Territory",
  QLD: "Queensland",
  SA: "South Australia",
  TAS: "Tasmania",
  VIC: "Victoria",
  WA: "Western Australia",
};

export function worldPlace(value: string) {
  const suffix = value.slice(value.lastIndexOf(", ") + 2);
  const country =
    suffix === "UK"
      ? "United Kingdom"
      : provinces[suffix]
        ? "Canada"
        : australianStates[suffix]
          ? "Australia"
          : suffix;
  return {
    value,
    detail: `City · ${country}`,
    country,
    aliases: provinces[suffix] ?? australianStates[suffix] ?? localNames[value],
  };
}
