/**
 * A sport as a reader writes it.
 *
 * The stores key sports as one lowercase word ("icehockey", "amfootball",
 * "rugbyleague"), the bet feeds as proper names ("Ice Hockey"), and each page
 * printed whichever it was handed: the settlement page read "tennis" beside
 * the arb tracker's "Tennis", and the mapping page's chips said "amfootball".
 * This is the one place a sport is turned into words.
 */
const NAMES: Record<string, string> = {
  amfootball: 'American Football',
  americanfootball: 'American Football',
  football: 'American Football',
  aussierules: 'Aussie Rules',
  australianrules: 'Aussie Rules',
  icehockey: 'Ice Hockey',
  hockey: 'Ice Hockey',
  rugbyleague: 'Rugby League',
  rugbyunion: 'Rugby Union',
  tabletennis: 'Table Tennis',
  motorsport: 'Motor Sport',
  mma: 'MMA',
  esports: 'Esports',
};

export function sportName(sport: string | null | undefined): string {
  if (!sport) return '';
  const key = sport.toLowerCase().replace(/[^a-z]/g, '');
  if (NAMES[key]) return NAMES[key];
  // Already words ("Ice Hockey") or a single word ("tennis"): capitalise each.
  return sport.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
