import { places } from "../../../src/preference-places";
import { preferenceSuggestions } from "../../../src/preference-suggestions";
import { titles } from "../../../src/preference-titles";

// These catalogs never go through React, the server, or a third-party search service.
export type SearchRequest = {
  field: "titles" | "locations";
  query: string;
  selected: string[];
};

self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  const { field, query, selected } = data;
  const catalog = field === "titles" ? titles : places;
  self.postMessage({ field, query, results: preferenceSuggestions(catalog, query, selected) });
};
