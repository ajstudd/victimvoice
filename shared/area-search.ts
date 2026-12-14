export type AreaOption = { id: string; name: string; detail?: string | null };

export const supportAreaPreferenceKey = "support_area_preference";

export function supportAreaPreference(metadata?: Record<string, unknown>): string | undefined {
  const value = metadata?.[supportAreaPreferenceKey];
  return typeof value === "string" ? value : undefined;
}
function terms(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
}

export function searchAreas<T extends AreaOption>(areas: readonly T[], query: string) {
  const words = terms(query);
  return words.length ? areas.filter((area) => {
    const searchable = terms([area.name, area.detail].filter(Boolean).join(" ")).join(" ");
    return words.every((word) => searchable.includes(word));
  }) : areas;
}
