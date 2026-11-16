export type SpotMode = "vendor" | "one-vendor" | "selected";

export type SpotGame = {
  gameKey: string;
  name: string;
  vendor: string;
  checkResult?: string;
};

export function filterSpotGames(games: SpotGame[], query: string) {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return games;
  return games.filter((game) => [game.name, game.gameKey, game.vendor].some((value) => value.toLowerCase().includes(keyword)));
}

export function toggleSpotGame(selected: string[], gameKey: string) {
  const id = gameKey.trim();
  if (!id) return selected;
  return selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
}

export function selectShownGames(selected: string[], shown: SpotGame[]) {
  const next = [...selected];
  for (const game of shown) {
    const id = game.gameKey.trim();
    if (id && !next.includes(id)) next.push(id);
  }
  return next;
}

export function clearSpotGames() {
  return [] as string[];
}

export function canStartSelectedSpot(selected: string[]) {
  return selected.length > 0;
}

export function spotSelectionCount(selected: string[]) {
  return selected.length;
}

export function switchSpotMode(next: SpotMode, selected: string[]) {
  return { mode: next, selected };
}

export function spotSelectAllGate(input: {
  draftQuery: string;
  submittedQuery: string;
  resultQuery: string | null;
  total: number;
  busy: boolean;
  rowCount: number;
}) {
  const draft = input.draftQuery.trim();
  const submitted = input.submittedQuery.trim();
  const result = input.resultQuery === null ? null : input.resultQuery.trim();
  const aligned = !input.busy && result !== null && draft === submitted && submitted === result;
  const tooMany = aligned && submitted.length > 0 && input.total > 100;
  return {
    enabled: aligned && input.rowCount > 0 && !tooMany,
    tooMany,
    stale: !input.busy && result !== null && draft !== result,
    label: draft ? "全选当前搜索结果" as const : "全选本页" as const,
    query: aligned ? submitted : null,
  };
}
