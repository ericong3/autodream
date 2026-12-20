// One shop list for every "pick a shop": Data › Merchants + Data › Workshops, same name shown once.
export const shopList = (...lists: { id: string; name: string }[][]) =>
  [...new Map(lists.flat().filter((m) => m.name?.trim()).map((m) => [m.name.trim().toLowerCase(), { id: m.id, name: m.name.trim() }])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
