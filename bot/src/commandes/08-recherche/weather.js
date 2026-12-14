'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'weather',
  aliases: ['meteo', 'climat'],
  category: 'recherche',
  description: 'Affiche la météo en temps réel pour une ville',
  async execute(sock, m, from, args) {
    const city = args.join(' ').trim();
    if (!city) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_360'), 'Exemple : .meteo Douala']) });
    }

    try {
      const res = await axios.get(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, { timeout: 10000 });
      const data = res.data;

      const current = data.current_condition?.[0] || {};
      const area = data.nearest_area?.[0] || {};
      const cityName = area.areaName?.[0]?.value || city;
      const countryName = area.country?.[0]?.value || '';

      const tempC = current.temp_C || 'N/A';
      const feelsLike = current.FeelsLikeC || 'N/A';
      const humidity = current.humidity || 'N/A';
      const windSpeed = current.windspeedKmph || 'N/A';
      const condition = current.lang_fr?.[0]?.value || current.weatherDesc?.[0]?.value || 'Ensolleillé';

      const lines = [
        `🏙️ Ville : ${cityName}${countryName ? ', ' + countryName : ''}`,
        `🌡️ Température : ${tempC}°C (Ressenti : ${feelsLike}°C)`,
        `☁️ Condition : ${condition}`,
        `💧 Humidité : ${humidity}%`,
        `💨 Vent : ${windSpeed} km/h`
      ];

      const text = style.box('MÉTÉO DU JOUR - DJOUSSE TECH MD', lines);
      await sock.sendMessage(from, { text });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_205', { p1: city })]) });
    }
  }
};
