'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'forex',
  aliases: ['taux', 'devise', 'change'],
  category: 'recherche',
  description: 'Affiche les taux de change actuels des monnaies (USD, EUR, FCFA/XAF, GBP)',
  async execute(sock, m, from, args) {
    try {
      const base = (args[0] || 'USD').toUpperCase();
      const res = await axios.get(`https://open.er-api.com/v6/latest/${base}`, { timeout: 8000 });
      const rates = res.data?.rates || {};

      if (!rates || Object.keys(rates).length === 0) {
        return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_118', { p1: base })]) });
      }

      const usdRate = rates.USD ? rates.USD.toFixed(2) : '1.00';
      const eurRate = rates.EUR ? rates.EUR.toFixed(2) : 'N/A';
      const xafRate = rates.XAF ? rates.XAF.toFixed(2) : (rates.XOF ? rates.XOF.toFixed(2) : '655.96');
      const gbpRate = rates.GBP ? rates.GBP.toFixed(2) : 'N/A';
      const cadRate = rates.CAD ? rates.CAD.toFixed(2) : 'N/A';

      const lines = [
        `💱 Devise de base : 1 ${base}`,
        '',
        `💵 1 ${base} = ${xafRate} FCFA (XAF)`,
        `💶 1 ${base} = ${eurRate} EUR`,
        `💲 1 ${base} = ${usdRate} USD`,
        `💷 1 ${base} = ${gbpRate} GBP`,
        `🇨🇦 1 ${base} = ${cadRate} CAD`
      ];

      const text = style.box('TAUX DE CHANGE FOREX - DJOUSSE TECH MD', lines);
      await sock.sendMessage(from, { text });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_154') + e.message]) });
    }
  }
};
