import { NextRequest, NextResponse } from 'next/server';

function cleanQuery(raw: string): string {
  return raw
    .replace(/\((official|video|audio|letra|lyric|lyrics|en vivo|live|hd|4k|visualizer|remaster)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\b(feat\.?|ft\.?|prod\.?|official video|video oficial|audio oficial)\b/gi, ' ')
    .replace(/[|_•]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function GET(req: NextRequest) {
  const rawQuery = req.nextUrl.searchParams.get('q') || '';
  const query = cleanQuery(rawQuery);

  if (!query || query.length < 2) {
    return NextResponse.json({ artworkUrl: null });
  }

  // 1. Try Deezer public search API first (fast, huge Latin/Reggaeton/Salsa/Pop catalog, 500x500/1000x1000 HD)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const dzRes = await fetch(
      `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=1`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    clearTimeout(timer);
    if (dzRes.ok) {
      const dzData = await dzRes.json();
      const first = dzData?.data?.[0];
      const cover = first?.album?.cover_big || first?.album?.cover_xl || first?.album?.cover_medium;
      if (cover && typeof cover === 'string') {
        return NextResponse.json(
          { artworkUrl: cover },
          { headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' } }
        );
      }
    }
  } catch {}

  // 2. Fallback to iTunes Search API (600x600 HD)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=1`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    clearTimeout(timer);
    if (itRes.ok) {
      const itData = await itRes.json();
      const rawArt: string | undefined = itData?.results?.[0]?.artworkUrl100;
      if (rawArt) {
        const hdArt = rawArt.replace(/100x100bb/i, '600x600bb');
        return NextResponse.json(
          { artworkUrl: hdArt },
          { headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' } }
        );
      }
    }
  } catch {}

  return NextResponse.json(
    { artworkUrl: null },
    { headers: { 'Cache-Control': 'public, s-maxage=3600' } }
  );
}
