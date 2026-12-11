import { api } from '../api.js';
import { state, rememberWeatherCity } from '../store.js';
import { escapeHtml as esc, icon } from '../ui.js';

function weatherGlyph(weather) {
  const code = Number(weather?.code);
  if (!Number.isFinite(code)) return icon('sun', 18);
  if (code >= 51) {
    return `<svg class="icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 14.5h10.8a3.7 3.7 0 0 0 .5-7.3A5.2 5.2 0 0 0 7.7 6.3a4 4 0 0 0-1.2 8.2Z"/><path d="M9 17.5v2.2M13 17.5v2.2M17 17.5v2.2"/></svg>`;
  }
  if (code >= 1 && code <= 48) {
    return `<svg class="icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 16.5h11a3.8 3.8 0 0 0 .4-7.6A5.3 5.3 0 0 0 7.7 7.8a4.2 4.2 0 0 0-1.2 8.7Z"/></svg>`;
  }
  return icon('sun', 18);
}

export function renderTodayWeather(panel) {
  if (!state.weatherCities.length) return;
  const city = state.weatherCities.find(({ id }) => id === state.today.weatherCity);
  panel.innerHTML = `<section class="weather-card" aria-labelledby="weather-title">
    <div class="weather-head">
      <h2 id="weather-title"><span data-weather-icon>${icon('sun', 18)}</span> 今日天气</h2>
      <select aria-label="天气城市">
        <option value="">选城市</option>
        ${state.weatherCities.map(({ id, name }) => `<option value="${esc(id)}" ${id === city?.id ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select>
    </div>
    <div class="weather-detail" aria-live="polite"></div>
  </section>`;
  const select = panel.querySelector('select');
  const detail = panel.querySelector('.weather-detail');
  const iconSlot = panel.querySelector('[data-weather-icon]');
  select.addEventListener('change', () => {
    rememberWeatherCity(select.value);
    load();
  });
  let requestId = 0;

  async function load() {
    const id = ++requestId;
    const cityId = select.value;
    if (!cityId) {
      detail.textContent = '选城市后，搭配会参考当地气温和降水。';
      return;
    }
    detail.textContent = '正在查询当地天气…';
    try {
      const { forecasts } = await api.weather();
      if (!detail.isConnected || id !== requestId) return;
      const weather = forecasts[cityId];
      if (!weather) throw new Error('这座城市的预报暂时不可用');
      if (iconSlot) iconSlot.innerHTML = weatherGlyph(weather);
      const degree = (number) => Math.round(number) + '°';
      const precipitation = Number.isFinite(weather.precipitation) ? ' · 降水概率最高 ' + weather.precipitation + '%' : '';
      detail.innerHTML = `<div class="weather-readings">
        <strong>${degree(weather.temperature)}</strong>
        <div><b>${esc(weather.condition)}</b><p>体感 ${degree(weather.apparent)} · ${degree(weather.min)} 至 ${degree(weather.max)}${precipitation}</p></div>
      </div>
      <p class="weather-advice">${esc(weather.advice)}</p>
      <a class="weather-source" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">天气数据来自 Open-Meteo</a>`;
    } catch (err) {
      if (!detail.isConnected || id !== requestId) return;
      const message = document.createElement('p');
      message.textContent = err.message;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'link';
      retry.textContent = '重试';
      retry.addEventListener('click', load);
      detail.replaceChildren(message, retry);
    }
  }
  load();
}
