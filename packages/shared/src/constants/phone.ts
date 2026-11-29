/**
 * Regular expression matching standard Bangladeshi phone numbers
 * Accepts formats: +8801XXXXXXXXX, 8801XXXXXXXXX, 01XXXXXXXXX
 * Valid mobile operator prefixes in Bangladesh: 13, 14, 15, 16, 17, 18, 19
 */
export const BD_PHONE_REGEX = /^(?:\+?880|0)?(1[3-9]\d{8})$/;

export const BD_COUNTRY_CODE = '+880';
