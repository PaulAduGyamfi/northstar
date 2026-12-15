import us from "./places-us.json";
import world from "./places-world.json";
import { usPlace, worldPlace } from "./preference-geography";
import { indexCatalog, LOCATION_SUGGESTIONS } from "./preference-suggestions";

// Both city files are ordered by population. Keep state and country choices
// distinct from cities even if they share a name.
export const places = indexCatalog([
  ...LOCATION_SUGGESTIONS.map(({ item }) => item),
  ...us.map(([name, code]) => usPlace(`${name}, ${code}`)),
  ...world.cities.map(worldPlace),
  ...world.countries.map((value) => ({ value, detail: "Country" })),
  ...world.regions.map((value) => ({ value, detail: "Region" })),
]);
