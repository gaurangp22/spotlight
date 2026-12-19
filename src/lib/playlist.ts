/** Export CSV (including quoted commas) or one Song | Artist / Song - Artist per line. */
function parseRows(input: string) {
  const separator = input.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i <= input.length; i++) {
    const char = input[i] || '\n';
    if (char === '"') { if (quoted && input[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && char === separator) { row.push(cell.trim()); cell = ''; }
    else if (!quoted && char === '\n') { row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
    else if (char !== '\r') cell += char;
  }
  if (quoted) throw new Error('Close the quotation marks in your list.');
  return rows;
}

export function parseTrackList(input: string) {
  const rows = parseRows(input);
  const header = rows[0]?.map((value) => value.toLowerCase()) || [];
  const titleIndex = header.findIndex((value) => ['track name', 'name', 'song', 'title', 'track'].includes(value));
  const artistIndex = header.findIndex((value) => ['artist name(s)', 'artist name', 'artist', 'artists'].includes(value));
  const data = titleIndex >= 0 ? rows.slice(1) : rows;
  return data.slice(0, 100).map((cells) => {
    if (titleIndex >= 0) return { title: cells[titleIndex] || '', artist: cells[artistIndex] || '' };
    if (cells.length > 1) return { title: cells[0], artist: cells[1] };
    const parts = cells[0].split(/\s+\|\s+|\s+[–—-]\s+/); return { title: parts[0], artist: parts.slice(1).join(' - ') };
  }).filter((row) => !!row.title).map((row) => ({ title: row.title.slice(0, 300), artist: row.artist.slice(0, 300) }));
}

export function parseRatings(input: string, scale: number) {
  const [names, ...rows] = parseRows(input);
  const header = (names || []).map(name => name.toLowerCase());
  const find = (...labels: string[]) => header.findIndex(label => labels.includes(label));
  const title = find('title', 'track name', 'name', 'album', 'track', 'song');
  const artist = find('artist', 'artist name', 'artist name(s)', 'creator', 'author', 'director');
  const album = find('album', 'album name');
  const score = find('score', 'rating', 'stars');
  const review = find('review', 'notes', 'comment');
  if (title < 0 || score < 0) throw new Error('Include a header with Title and Rating columns.');
  if (!rows.length || rows.length > 30) throw new Error('Paste 1 to 30 ratings at a time.');
  return rows.map((row, i) => {
    const n = Number(row[score]);
    if (!row[title] || !row[score] || !Number.isFinite(n) || n < 0 || n > scale) throw new Error('Check the title and rating on row ' + (i + 2) + '.');
    if ((row[review] || '').length > 10000) throw new Error('Shorten the review on row ' + (i + 2) + ' to 10,000 characters.');
    return { ...(album >= 0 && album !== title && row[album] ? { album: row[album] } : {}), title: row[title], artist: row[artist] || '', score: 10 * n / scale, review: row[review] || '' };
  });
}
