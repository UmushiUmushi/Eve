// 24 major timezones for select menus and command choices (UTC-12 through UTC+12)
export const TIMEZONES = [
  { label: 'UTC-12: Baker Island', value: 'Etc/GMT+12' },
  { label: 'UTC-11: American Samoa', value: 'Pacific/Pago_Pago' },
  { label: 'UTC-10: Hawaii', value: 'Pacific/Honolulu' },
  { label: 'UTC-9: Alaska', value: 'America/Anchorage' },
  { label: 'UTC-8: Pacific Time (US/Canada)', value: 'America/Los_Angeles' },
  { label: 'UTC-7: Mountain Time (US/Canada)', value: 'America/Denver' },
  { label: 'UTC-6: Central Time (US/Canada)', value: 'America/Chicago' },
  { label: 'UTC-5: Eastern Time (US/Canada)', value: 'America/New_York' },
  { label: 'UTC-4: Atlantic Time (Canada)', value: 'America/Halifax' },
  { label: 'UTC-3: Buenos Aires / São Paulo', value: 'America/Sao_Paulo' },
  { label: 'UTC-2: South Georgia', value: 'Atlantic/South_Georgia' },
  { label: 'UTC-1: Azores', value: 'Atlantic/Azores' },
  { label: 'UTC+0: London / Reykjavik', value: 'Europe/London' },
  { label: 'UTC+1: Central Europe (Berlin/Paris)', value: 'Europe/Berlin' },
  { label: 'UTC+2: Eastern Europe (Helsinki/Cairo)', value: 'Europe/Helsinki' },
  { label: 'UTC+3: Moscow / Istanbul', value: 'Europe/Moscow' },
  { label: 'UTC+4: Dubai / Baku', value: 'Asia/Dubai' },
  { label: 'UTC+5: Karachi / Tashkent', value: 'Asia/Karachi' },
  { label: 'UTC+6: Dhaka / Almaty', value: 'Asia/Dhaka' },
  { label: 'UTC+7: Bangkok / Jakarta', value: 'Asia/Bangkok' },
  { label: 'UTC+8: China / Singapore / Perth', value: 'Asia/Shanghai' },
  { label: 'UTC+9: Japan / Korea', value: 'Asia/Tokyo' },
  { label: 'UTC+10: Sydney / Melbourne', value: 'Australia/Sydney' },
  { label: 'UTC+11: Solomon Islands / New Caledonia', value: 'Pacific/Guadalcanal' },
  { label: 'UTC+12: New Zealand (Auckland)', value: 'Pacific/Auckland' },
] as const;

/** Schema default for new guilds. Must be one of TIMEZONES above. */
export const DEFAULT_TIMEZONE = 'America/Los_Angeles';

export function getTimezoneLabel(iana: string): string {
  return TIMEZONES.find((tz) => tz.value === iana)?.label ?? iana;
}
