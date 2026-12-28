import { Glass } from 'glisse';
import {
  ChevronDown,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  MapPin,
  RefreshCw,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeWmoCode,
  fetchFarmWeather,
  formatAgo,
  getFarmWeatherAdvisory,
  isCacheFresh,
  loadCachedWeather,
  loadSavedLocation,
  saveCachedWeather,
  saveLocation,
  searchFarmLocations,
  type CachedWeather,
  type FarmLocation,
  type WeatherIconKey,
} from '../lib/weather';

const ICONS: Record<WeatherIconKey, LucideIcon> = {
  sun: Sun,
  'partly-cloudy': CloudSun,
  cloud: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  storm: CloudLightning,
};

const SEVERITY_STYLES = {
  good: 'bg-emerald-600/80 text-white',
  caution: 'bg-amber-500/90 text-black',
  warning: 'bg-rose-600/85 text-white',
} as const;

function dayName(date: string, index: number): string {
  if (index === 0) return 'Today';
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en', { weekday: 'short' });
}

export function WeatherStrip() {
  const [location, setLocation] = useState<FarmLocation>(() => loadSavedLocation());
  const [cache, setCache] = useState<CachedWeather | null>(() => loadCachedWeather());
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FarmLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState('');
  const requestId = useRef(0);

  const load = useCallback(async (loc: FarmLocation, force: boolean) => {
    const cached = loadCachedWeather();
    if (!force && cached && isCacheFresh(cached, loc)) {
      setCache(cached);
      setStale(false);
      return;
    }
    const id = ++requestId.current;
    setLoading(true);
    try {
      const forecast = await fetchFarmWeather(loc);
      if (id !== requestId.current) return;
      const next: CachedWeather = { location: loc, forecast, fetchedAt: Date.now() };
      saveCachedWeather(next);
      setCache(next);
      setStale(false);
    } catch {
      if (id !== requestId.current) return;
      setStale(true);
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setNow(Date.now());
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(location, false), 0);
    return () => window.clearTimeout(timer);
  }, [location, load]);

  useEffect(() => {
    const onOnline = () => void load(location, false);
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [location, load]);

  const runSearch = async () => {
    setSearching(true);
    setSearchNote('');
    try {
      const found = await searchFarmLocations(query);
      setResults(found);
      if (found.length === 0) setSearchNote('No matching towns found');
    } catch {
      setResults([]);
      setSearchNote('Search needs a connection');
    } finally {
      setSearching(false);
    }
  };

  const pickLocation = (loc: FarmLocation) => {
    saveLocation(loc);
    setLocation(loc);
    setResults([]);
    setQuery('');
    setSearchNote('');
  };

  const showing = cache;
  const placeName = showing?.location.name ?? location.name;
  const offline = stale || (typeof navigator !== 'undefined' && !navigator.onLine);

  let header: React.ReactNode;
  if (showing) {
    const c = showing.forecast.current;
    const desc = describeWmoCode(c.weatherCode);
    const Icon = ICONS[desc.icon];
    header = (
      <>
        <Icon className="h-7 w-7 shrink-0 text-white" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-bold text-white">
            {Math.round(c.temperature)}°C · {desc.label}
          </span>
          <span className="block truncate text-xs font-medium text-white/85">
            Rain {Math.round(c.rainProbability)}% · {Math.round(c.windSpeed)} km/h · {placeName}
          </span>
        </span>
      </>
    );
  } else {
    header = (
      <>
        <Cloud className="h-7 w-7 shrink-0 text-white" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-bold text-white">
            {loading ? 'Loading weather…' : 'Weather unavailable offline'}
          </span>
          <span className="block truncate text-xs font-medium text-white/85">{placeName}</span>
        </span>
      </>
    );
  }

  const today = showing?.forecast.daily[0];
  const advisory =
    showing && today ? getFarmWeatherAdvisory(showing.forecast.current, today) : null;

  return (
    <Glass variant="regular" className="rounded-3xl p-2 sm:p-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls="weather-strip-details"
        aria-label={`Farm weather for ${placeName}. ${expanded ? 'Collapse' : 'Expand'} details`}
        className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        {header}
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-white transition-transform ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div id="weather-strip-details" className="mt-2 space-y-3 px-1 pb-1">
          {advisory && (
            <p
              className={`rounded-2xl px-3 py-2.5 text-sm font-semibold ${SEVERITY_STYLES[advisory.severity]}`}
            >
              {advisory.message}
            </p>
          )}

          {showing && (
            <ul className="divide-y divide-white/15" aria-label="5-day forecast">
              {showing.forecast.daily.map((d, i) => {
                const Icon = ICONS[describeWmoCode(d.weatherCode).icon];
                return (
                  <li key={d.date} className="flex min-h-11 items-center gap-2 py-1.5 text-sm text-white">
                    <span className="w-12 shrink-0 font-bold">{dayName(d.date, i)}</span>
                    <Icon className="h-5 w-5 shrink-0" aria-label={describeWmoCode(d.weatherCode).label} />
                    <span className="flex-1 text-right font-semibold">
                      {Math.round(d.tempMin)}° / {Math.round(d.tempMax)}°C
                    </span>
                    <span className="w-24 shrink-0 text-right text-xs font-medium text-white/90">
                      {Math.round(d.rainProbMax)}% · {d.rainSumMm.toFixed(1)} mm
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-white/85">
              {showing
                ? offline
                  ? `Offline · updated ${formatAgo(showing.fetchedAt, now)}`
                  : `Updated ${formatAgo(showing.fetchedAt, now)}`
                : 'No forecast saved yet'}
            </span>
            <button
              type="button"
              onClick={() => void load(location, true)}
              disabled={loading}
              aria-label="Refresh weather"
              className="flex min-h-11 items-center gap-2 rounded-2xl bg-white/15 px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <label className="sr-only" htmlFor="weather-location-search">
              Change location
            </label>
            <input
              id="weather-location-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Change location (town name)"
              className="min-h-11 min-w-0 flex-1 rounded-2xl bg-black/35 px-3 text-sm text-white placeholder:text-white/70 focus-visible:outline-2 focus-visible:outline-white"
            />
            <button
              type="submit"
              disabled={searching || query.trim().length < 2}
              aria-label="Search location"
              className="flex min-h-11 items-center gap-2 rounded-2xl bg-white/15 px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              {searching ? '…' : 'Search'}
            </button>
          </form>

          {searchNote && <p className="text-xs font-medium text-white/85">{searchNote}</p>}
          {results.length > 0 && (
            <ul className="space-y-1" aria-label="Location results">
              {results.map((r) => (
                <li key={`${r.latitude},${r.longitude}`}>
                  <button
                    type="button"
                    onClick={() => pickLocation(r)}
                    className="min-h-11 w-full rounded-2xl bg-black/30 px-3 text-left text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-white"
                  >
                    {[r.name, r.region, r.country].filter(Boolean).join(', ')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Glass>
  );
}
