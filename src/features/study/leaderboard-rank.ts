export function displayLeaderboardRank(rank: number, topCount = 30) {
  return rank > topCount ? 3 * rank - 62 : rank
}
