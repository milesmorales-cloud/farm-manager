import { Capacitor, CapacitorHttp } from '@capacitor/core';

export interface FarmLocation {
  name: string;
  region?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

export interface CurrentWeather {
  temperature: number;
  humidity: number;
  rainProbability: number;
  windSpeed: number;
  weatherCode: number;
}

export interface DailyWeather {
  date: string;
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  rainProbMax: number;
  rainSumMm: number;
  windMax: number;
}

export interface WeatherForecast {
  current: CurrentWeather;
  daily: DailyWeather[];
}

export interface CachedWeather {
  location: FarmLocation;
  forecast: WeatherForecast;
  fetchedAt: number;
}

export type WeatherIconKey = 'sun' | 'partly-cloudy' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'storm';
export type AdvisorySeverity = 'good' | 'caution' | 'warning';

export const DEFAULT_FARM_LOCATION: FarmLocation = {
  name: 'Dar es Salaam',
  country: 'Tanzania',
  latitude: -6.7924,
  longitude: 39.2083,
};

export const WEATHER_LOCATION_KEY = 'farm_manager_weather_location';
export const WEATHER_CACHE_KEY = 'farm_manager_weather_cache';
export const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;

export function describeWmoCode(code: number): { label: string; icon: WeatherIconKey } {
  if (code === 0) return { label: 'Clear sky', icon: 'sun' };
  if (code === 1) return { label: 'Mostly clear', icon: 'sun' };
  if (code === 2) return { label: 'Partly cloudy', icon: 'partly-cloudy' };
  if (code === 3) return { label: 'Overcast', icon: 'cloud' };
  if (code === 45 || code === 48) return { label: 'Fog', icon: 'fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', icon: 'drizzle' };
  if (code >= 61 && code <= 67) return { label: 'Rain', icon: 'rain' };
  if (code >= 71 && code <= 77) return { label: 'Snow', icon: 'cloud' };
  if (code >= 80 && code <= 82) return { label: 'Rain showers', icon: 'rain' };
  if (code === 85 || code === 86) return { label: 'Snow showers', icon: 'cloud' };
  if (code >= 95 && code <= 99) return { label: 'Thunderstorm', icon: 'storm' };
  return { label: 'Unknown', icon: 'cloud' };
}

export function getFarmWeatherAdvisory(
  current: Pick<CurrentWeather, 'rainProbability' | 'windSpeed'>,
  today: Pick<DailyWeather, 'tempMax' | 'rainProbMax' | 'rainSumMm' | 'windMax'>,
): { message: string; severity: AdvisorySeverity } {
  const rainProb = Math.max(current.rainProbability, today.rainProbMax);
  if (rainProb >= 60 || today.rainSumMm >= 5) {
    return { severity: 'caution', message: 'Rain expected — delay spraying or fertilizer top-dressing' };
  }
  if (Math.max(current.windSpeed, today.windMax) >= 20) {
    return { severity: 'caution', message: 'Windy conditions — avoid spraying to prevent drift' };
  }
  if (today.tempMax >= 33) {
    return { severity: 'warning', message: 'High heat — ensure livestock shade and fresh water' };
  }
  return { severity: 'good', message: 'Good field conditions for spraying and outdoor work' };
}

function isLocation(v: unknown): v is FarmLocation {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.name === 'string' && typeof o.latitude === 'number' && typeof o.longitude === 'number';
}

export function loadSavedLocation(): FarmLocation {
  try {
    const raw = localStorage.getItem(WEATHER_LOCATION_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isLocation(parsed)) return parsed;
    }
  } catch {
    /* ignore corrupt storage */
  }
  return DEFAULT_FARM_LOCATION;
}

export function saveLocation(location: FarmLocation): void {
  try {
    localStorage.setItem(WEATHER_LOCATION_KEY, JSON.stringify(location));
  } catch {
    /* storage unavailable */
  }
}

export function loadCachedWeather(): CachedWeather | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedWeather>;
    if (
      parsed &&
      isLocation(parsed.location) &&
      typeof parsed.fetchedAt === 'number' &&
      parsed.forecast?.current &&
      Array.isArray(parsed.forecast.daily) &&
      parsed.forecast.daily.length > 0
    ) {
      return parsed as CachedWeather;
    }
  } catch {
    /* ignore corrupt storage */
  }
  return null;
}

export function saveCachedWeather(cache: CachedWeather): void {
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* storage unavailable */
  }
}

export function isSameLocation(a: FarmLocation, b: FarmLocation): boolean {
  return a.latitude === b.latitude && a.longitude === b.longitude;
}

export function isCacheFresh(cache: CachedWeather, location: FarmLocation, now = Date.now()): boolean {
  return isSameLocation(cache.location, location) && now - cache.fetchedAt < WEATHER_CACHE_TTL_MS;
}

export function formatAgo(timestamp: number, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

async function getJson(url: string): Promise<unknown> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({ url });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

interface OpenMeteoResponse {
  current: {
    temperature_2m: number;
    relative_humidity_2m: number;
    precipitation_probability?: number;
    weather_code: number;
    wind_speed_10m: number;
  };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: (number | null)[];
    precipitation_sum: (number | null)[];
    wind_speed_10m_max: number[];
  };
}

export async function fetchFarmWeather(location: FarmLocation): Promise<WeatherForecast> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${location.latitude}&longitude=${location.longitude}` +
    '&current=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,wind_speed_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max' +
    '&timezone=auto&forecast_days=5';
  const data = (await getJson(url)) as OpenMeteoResponse;
  const c = data.current;
  const d = data.daily;
  if (!c || !d || !Array.isArray(d.time)) throw new Error('Malformed weather response');
  return {
    current: {
      temperature: c.temperature_2m,
      humidity: c.relative_humidity_2m,
      rainProbability: c.precipitation_probability ?? d.precipitation_probability_max[0] ?? 0,
      windSpeed: c.wind_speed_10m,
      weatherCode: c.weather_code,
    },
    daily: d.time.map((date, i) => ({
      date,
      weatherCode: d.weather_code[i],
      tempMax: d.temperature_2m_max[i],
      tempMin: d.temperature_2m_min[i],
      rainProbMax: d.precipitation_probability_max[i] ?? 0,
      rainSumMm: d.precipitation_sum[i] ?? 0,
      windMax: d.wind_speed_10m_max[i],
    })),
  };
}

export async function searchFarmLocations(query: string): Promise<FarmLocation[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`;
  const data = (await getJson(url)) as {
    results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[];
  };
  return (data.results ?? []).map((r) => ({
    name: r.name,
    region: r.admin1,
    country: r.country,
    latitude: r.latitude,
    longitude: r.longitude,
  }));
}
