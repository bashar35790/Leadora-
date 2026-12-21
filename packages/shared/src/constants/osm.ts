/**
 * OpenStreetMap (ODbL) integration constants.
 *
 * OSM data may be stored with attribution "© OpenStreetMap contributors".
 * Queries are always restricted to small named areas — never a whole city.
 */
export const OSM_ATTRIBUTION_TEXT = '© OpenStreetMap contributors';

export const OSM_ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';

/** Supported OSM `shop=*` tags for DokanMela lead categories. */
export const OSM_SUPPORTED_SHOP_TAGS = [
  'clothes',
  'boutique',
  'cosmetics',
  'shoes',
  'gift',
  'jewelry',
  'bag',
  'fabric',
  'beauty',
  'perfumery',
] as const;

export type OsmShopTag = (typeof OSM_SUPPORTED_SHOP_TAGS)[number];

/** Maps a search category to matching OSM `shop` tag values. */
export const OSM_CATEGORY_SHOP_TAGS: Readonly<
  Record<string, readonly OsmShopTag[]>
> = {
  clothing: ['clothes', 'boutique', 'fabric'],
  fashion: ['clothes', 'boutique'],
  boutique: ['boutique', 'clothes'],
  cosmetics: ['cosmetics', 'beauty', 'perfumery'],
  beauty: ['beauty', 'cosmetics'],
  shoes: ['shoes'],
  footwear: ['shoes'],
  gift: ['gift'],
  jewelry: ['jewelry'],
  jewellery: ['jewelry'],
  bags: ['bag'],
};

/** OSM tag-to-field mapping used when normalizing Overpass elements. */
export const OSM_TAG_TO_FIELD = {
  name: 'name',
  phone: ['phone', 'contact:phone'],
  website: ['website', 'contact:website'],
  facebook: ['contact:facebook'],
  latitude: 'lat',
  longitude: 'lon',
} as const;

export const OSM_FUZZY_MATCH_DISTANCE_METERS = 150;

export const OSM_FUZZY_MATCH_THRESHOLD = 0.88;
