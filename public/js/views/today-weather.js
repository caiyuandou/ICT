import { api } from '../api.js';
import { state, rememberWeatherCity } from '../store.js';
import { escapeHtml as esc, icon } from '../ui.js';

export function renderTodayWeather(panel) {
  if (!state.weatherCities.length) return;
  const city = state.weatherCities.find(({ id }) => id === state.today.weatherCity);
  panel.innerHTML = `<section class="weather-card" aria-labelledby="weather-title">
    <div class="weather-head">
      <h2 id="weather-title">${icon('sun', 18)} 今日天气</h2>
      <select aria-label="天气城市">
        <option value="">选城市</option>
        ${state.weatherCities.map(({ id, name }) => `<option value="${esc(id)}" ${id === city?.id ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select>
    </div>
    <div class="weather-detail" aria-live="polite"></div>
  </section>`;
  const select = panel.querySelector('select');
  const detail = panel.querySelector('.weather-detail');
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
